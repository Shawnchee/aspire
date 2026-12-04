// Aspire public API (docs/perps-hackathon/API.md): read routes plus RFQ quotes, CORS open, no secret. Nothing here signs a transaction.
import { addReservation } from "../rfq/reservations.js";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { HedgeKeeper } from "../hedge/keeper.js";
import type { PoolState } from "../chain/types.js";
import type { PriceResult, PriceFailure } from "../pricer/consensus.js";
import { parseQuoteRequest, quotePool } from "../aspire/quote.js";
import { riskSummary } from "../aspire/summary.js";
import { parseRfqRequest, quoteRfq, type OptKind, type RfqRequest } from "../rfq/rfq.js";
import { RfqBook, type StoredQuote } from "../rfq/store.js";
import { SlidingLimiter, clientKey } from "./limits.js";
import { secretOk } from "./server.js";
import { utils } from "@anchor-lang/core";
import { BoardCache, BOARD_CACHE_MS, BOARD_SIGNED_SIZES, BOARD_DEFAULT_SIZE, BOARD_MAX_CACHED, buildBoard, listedExpiries, normalizeBoardSize, pickBestExpiry, type CellSigner } from "../rfq/board.js";
import { MESSAGE_FORMAT, SignedQuoteStore, clampTtlSecs, loadQuoteSigner, signedQuotaPerBoard, type QuoteSigner, type SignedQuoteBody } from "../rfq/signer.js";

export interface AspireDeps {
  keeper: () => HedgeKeeper | null;
  pool: () => Promise<PoolState | null>;
  /** Spot for quotes (Phoenix mark the keeper last saw, or a fresh read). */
  spot: () => Promise<number | null>;
  price: (type: "put" | "call", strike: number, expiryMs: number, size: number, quick: boolean, spot: number) => PriceResult | PriceFailure;
  now?: () => number;
  rfq?: RfqBook;
  /** Board quote signer (dedicated ed25519 key). Defaults to an ephemeral key. */
  signer?: QuoteSigner;
  /** Board quote validity in seconds (clamped 30..300, default 120). */
  quoteTtlSecs?: number;
  signedQuotes?: SignedQuoteStore;
  /** Max POST /board/take attempts per client IP per minute (default 10). */
  takePerIpPerMinute?: number;
  /** Max POST /board/take attempts in total per minute (default 30). */
  takeGlobalPerMinute?: number;
  /** WORKER_SHARED_SECRET: X-Client-IP is trusted only on requests that present it. */
  sharedSecret?: string;
}

const clampInt = (v: string | undefined, def: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : def;
};

export function aspireRoutes(d: AspireDeps) {
  const app = new Hono();
  const now = d.now ?? Date.now;
  app.use("*", cors({ origin: "*", allowMethods: ["GET", "POST"] }));
  const book = d.rfq ?? new RfqBook(now);
  const keeperOr503 = () => d.keeper();

  app.get("/risk", (c) => {
    const k = keeperOr503();
    const r = k?.risk;
    if (!r) return c.json({ error: "risk not computed yet (keeper starting or chain unavailable)" }, 503);
    return c.json(r);
  });

  app.get("/hedge/status", (c) => {
    const k = keeperOr503();
    if (!k) return c.json({ error: "hedge keeper not running" }, 503);
    return c.json(k.status());
  });

  app.get("/hedge/fills", (c) => {
    const k = keeperOr503();
    if (!k) return c.json({ error: "hedge keeper not running" }, 503);
    const limit = clampInt(c.req.query("limit"), 50, 500);
    return c.json(k.ledger.fills.slice(-limit).reverse());
  });

  app.get("/hedge/history", (c) => {
    const k = keeperOr503();
    if (!k) return c.json({ error: "hedge keeper not running" }, 503);
    const limit = clampInt(c.req.query("limit"), 500, 5000);
    return c.json(k.ledger.history.slice(-limit));
  });

  app.get("/quote", async (c) => {
    const req = parseQuoteRequest(c.req.query());
    if (typeof req === "string") return c.json({ error: req }, 400);
    const [spot, pool] = await Promise.all([d.spot().catch(() => null), d.pool().catch(() => null)]);
    if (spot === null) return c.json({ error: "no spot price available" }, 503);
    const q = quotePool(req, { spot, nowSecs: Math.floor(now() / 1000), pool, price: (t, k, e, s, quick) => d.price(t, k, e, s, quick, spot) });
    return c.json(q);
  });

  /** Spot, pool and market, plus a quote function over them (shared by POST /rfq and the board). */
  async function rfqContext() {
    const [spot, pool] = await Promise.all([d.spot().catch(() => null), d.pool().catch(() => null)]);
    if (spot === null) return null;
    const nowSecs = Math.floor(now() / 1000);
    const st = d.keeper()?.status();
    const market = { mark: st?.mark ?? spot, takerFee: st?.config.takerFee ?? 0.00035, lotSol: st?.config.lotSol ?? 0.01, maxNotionalUsd: st?.config.maxNotionalUsd ?? 100 };
    const poolCheck = (kind: OptKind, strike: number, size: number, expiry: number) => {
      const p = quotePool({ side: kind, strike, size, expiry }, { spot, nowSecs, pool, price: (t, k, e, s, qk) => d.price(t, k, e, s, qk, spot) });
      return { accepted: p.accepted, premiumUsd: p.premiumUsd, reasons: p.reasons };
    };
    return {
      spot, poolCheck,
      quote: (req: RfqRequest) => {
        const quick = req.expiry - nowSecs < 3600;
        return quoteRfq(req, {
          spot, nowSecs, market,
          ivs: (kind: OptKind, strike: number, expiry: number) => {
            const r = d.price(kind, strike, expiry * 1000, 1, quick, spot);
            return r.ok ? { fairIv: r.fairIv, bidIv: r.bidIv } : { reason: r.reason };
          },
          poolCheck: (kind, strike, size, expiry) => {
            const p = quotePool({ side: kind, strike, size, expiry }, { spot, nowSecs, pool, price: (t, k, e, s, qk) => d.price(t, k, e, s, qk, spot) });
            return { accepted: p.accepted, premiumUsd: p.premiumUsd, reasons: p.reasons };
          },
        });
      },
    };
  }

  // ---------------- RFQ: firm quotes for vanilla / vertical / butterfly / condor / iron_condor ----------------
  app.post("/rfq", async (c) => {
    const body = await c.req.json().catch(() => null);
    const req = parseRfqRequest(body);
    if (typeof req === "string") return c.json({ error: req }, 400);
    const ctx = await rfqContext();
    if (!ctx) return c.json({ error: "no spot price available" }, 503);
    const q = ctx.quote(req);
    if ("error" in q) return c.json({ error: q.error }, 422);
    return c.json(book.add(q));
  });

  // ---------------- Standing board: firm quotes signed by Aspire's quote key ----------------
  // GET /board prices one listed expiry and signs a quote for every cell the pool would take (fixed premium, valid for the TTL).
  // The board is re-signed every 30 s per (expiry, size) and shared; older quotes stay takeable until their own validUntil.
  // Signed quotes live in their own bounded store (never the RFQ book). POST /board/take honours a signed quote at its signed
  // premium: it verifies the signature, expiry and single use, then re-checks only the pool's capacity. It never re-prices.
  const signer = d.signer ?? loadQuoteSigner(undefined).signer;
  const ttlMs = clampTtlSecs(d.quoteTtlSecs) * 1000;
  const perBoardQuota = signedQuotaPerBoard(ttlMs / 1000);
  const signed = d.signedQuotes ?? new SignedQuoteStore(now, perBoardQuota * 24, perBoardQuota);
  // Signed boards and indicative boards live in separate caches, so indicative sizes can never push a signed board out. The signed cache
  // holds at most 5 listed expiries x 4 signed sizes = 20 live keys (cap 24), and `lastSigned` independently allows one signed rebuild
  // per (expiry, size) per 30 s, so no cache churn can cause extra signing.
  const signedBoards = new BoardCache(now);
  const indicativeBoards = new BoardCache(now);
  const lastSigned = new Map<string, number>();
  const bestCache = new Map<number, { at: number; res: ReturnType<typeof pickBestExpiry> & { size: number; byExpiry: { expiry: number; accepted: number; total: number }[] } }>();
  const listed = () => listedExpiries(now());
  const signCell: CellSigner = (cell) => {
    const { quote, signature } = signer.signQuote({ ...cell, validUntil: now() + ttlMs });
    const r = signed.add(quote, signature, `${cell.expiry}|${cell.size}`);
    return r.ok ? { quote, signature } : { error: r.reason };
  };
  const takeLimiter = new SlidingLimiter(d.takePerIpPerMinute ?? 10, 60_000, now);
  const takeGlobalLimiter = new SlidingLimiter(d.takeGlobalPerMinute ?? 30, 60_000, now);
  const validWallet = (v: unknown): v is string => {
    if (typeof v !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v)) return false;
    try { return utils.bytes.bs58.decode(v).length === 32; } catch { return false; }
  };
  const parseSize = (raw: unknown): number | string => normalizeBoardSize(raw === undefined ? BOARD_DEFAULT_SIZE : Number(raw)) ?? "size must be between 0.01 and 10 SOL";

  /** Pricing-only scan (nothing signed or stored): how many cells the pool would take per listed expiry. */
  async function bestExpiry(size: number) {
    const hit = bestCache.get(size);
    if (hit && now() - hit.at < BOARD_CACHE_MS) return hit.res;
    const ctx = await rfqContext();
    if (!ctx) throw new Error("no spot price available");
    const byExpiry = listed().map((expiry) => {
      const b = buildBoard({ expiry, size, spot: ctx.spot, nowMs: now() }, ctx.quote);
      const cells = [...b.puts, ...b.calls];
      return { expiry, accepted: cells.filter((c) => c.accepted).length, total: cells.length };
    });
    const res = { ...pickBestExpiry(now(), byExpiry), size, byExpiry };
    bestCache.set(size, { at: now(), res });
    if (bestCache.size > BOARD_MAX_CACHED) bestCache.delete(bestCache.keys().next().value!);
    return res;
  }

  app.get("/board/signer", (c) => c.json({ publicKey: signer.publicKey, scheme: "ed25519", message: MESSAGE_FORMAT, quoteTtlSecs: ttlMs / 1000 }));

  app.get("/board/best", async (c) => {
    const size = parseSize(c.req.query("size"));
    if (typeof size === "string") return c.json({ error: size }, 400);
    try { return c.json(await bestExpiry(size)); }
    catch (e) { return c.json({ error: (e as Error).message }, 503); }
  });

  app.get("/board", async (c) => {
    const size = parseSize(c.req.query("size"));
    if (typeof size === "string") return c.json({ error: size }, 400);
    try {
      const expRaw = c.req.query("expiry");
      const expiry = expRaw === undefined ? (await bestExpiry(size)).expiry : Number(expRaw);
      if (!Number.isInteger(expiry) || expiry <= 0) return c.json({ error: "expiry must be unix seconds" }, 400);
      if (!listed().includes(expiry)) return c.json({ error: `expiry must be a listed expiry: ${listed().join(", ")}` }, 400);
      const signable = BOARD_SIGNED_SIZES.includes(size);
      const cache = signable ? signedBoards : indicativeBoards;
      const board = await cache.get(expiry, size, async () => {
        const ctx = await rfqContext();
        if (!ctx) throw new Error("no spot price available");
        const key = `${expiry}|${size}`;
        let unsignedReason: string | undefined;
        if (!signable) unsignedReason = `indicative only: quotes are signed for sizes ${BOARD_SIGNED_SIZES.join(", ")} SOL`;
        else if (now() - (lastSigned.get(key) ?? -Infinity) < BOARD_CACHE_MS) unsignedReason = "this board was signed less than 30 s ago; the next set of quotes is signed shortly";
        else { lastSigned.set(key, now()); if (lastSigned.size > 64) lastSigned.delete(lastSigned.keys().next().value!); }
        return buildBoard({ expiry, size, spot: ctx.spot, nowMs: now(), signer: signer.publicKey, ...(unsignedReason ? { unsignedReason } : {}) }, ctx.quote, unsignedReason ? undefined : signCell);
      });
      return c.json(board);
    } catch (e) {
      return c.json({ error: (e as Error).message }, 503);
    }
  });

  app.post("/board/take", async (c) => {
    // X-Client-IP is only believed when the request carries the worker shared secret (i.e. it came through the app's proxy);
    // anyone else shares one bucket. A global limiter caps total take attempts too.
    const trusted = secretOk(c.req.header("authorization") ?? c.req.header("x-worker-secret"), d.sharedSecret);
    const ip = trusted ? clientKey(c.req.header("x-client-ip")) : "direct";
    const wait = Math.max(takeLimiter.check(ip), takeGlobalLimiter.check("*"));
    if (wait > 0) return c.json({ error: `too many take attempts; retry in ${wait}s` }, 429, { "Retry-After": String(wait) });
    takeLimiter.hit(ip);
    takeGlobalLimiter.hit("*");
    const b = (await c.req.json().catch(() => null)) as { quote?: Record<string, unknown>; signature?: unknown; taker?: unknown } | null;
    const q = b?.quote, sig = b?.signature;
    const bad = (m: string) => c.json({ error: m }, 400);
    if (!b || typeof b !== "object" || !q || typeof q !== "object" || typeof sig !== "string" || !sig || sig.length > 200) return bad("body must be { quote, signature, taker }");
    if (!validWallet(b.taker)) return bad("taker must be a base58 Solana public key (the wallet that will create the plan)");
    const taker = b.taker;
    // Canonical-form and signature check in one: a quote that is not exactly what we sign never verifies.
    if (!signer.verifyQuote(q as unknown as SignedQuoteBody, sig)) return c.json({ error: "bad signature: this quote was not signed by Aspire's quote key, or a field was changed or is not canonical" }, 401);
    const st = typeof q.quoteId === "string" ? signed.get(q.quoteId) : undefined;
    if (!st || st.signature !== sig) return c.json({ error: "unknown quote id: not issued by this worker (or already evicted)" }, 404);
    // From here on only the STORED quote is used. Every submitted field must equal it exactly.
    const quote = st.quote;
    for (const k of Object.keys(quote) as (keyof SignedQuoteBody)[]) if (q[k] !== quote[k]) return c.json({ error: `quote field ${k} does not match the issued quote` }, 401);
    if (now() >= quote.validUntil) return c.json({ error: "quote expired; fetch the board again" }, 410);
    if (st.takenAt !== null) return c.json({ error: "quote already taken" }, 409);
    // Capacity only: caps can change after signing. The signed premium is never re-priced.
    const ctx = await rfqContext();
    if (!ctx) return c.json({ error: "no spot price available" }, 503);
    const cap = ctx.poolCheck(quote.type, quote.strike, quote.size, quote.expiry);
    if (st.takenAt !== null) return c.json({ error: "quote already taken" }, 409); // someone took it while we awaited the pool
    if (!cap.accepted) return c.json({ error: `the pool cannot take this now: ${cap.reasons.join("; ")}`, reasons: cap.reasons }, 409);
    st.takenAt = now();
    st.taker = taker;
    addReservation({ taker, type: quote.type, strike: quote.strike, size: quote.size, expiry: quote.expiry, premiumUsd: quote.premiumUsd, validUntil: quote.validUntil, takenAt: st.takenAt });
    // The program's plan states a minimum premium as whole bps of notional per day (u16), so it cannot encode an exact USD price.
    // Round DOWN so the plan never demands more than the signed price; the worker honours the exact signed premium off-chain and
    // the on-chain round auction sets the actual premium.
    const notional = quote.strike * quote.size;
    const days = Math.max((quote.expiry - Math.floor(now() / 1000)) / 86_400, 1e-6);
    const exactBps = (quote.premiumUsd / notional / days) * 10_000;
    const minPremiumBpsPerDay = Math.min(65_535, Math.max(1, Math.floor(exactBps)));
    return c.json({
      quote, signature: st.signature, taker, takenAt: st.takenAt,
      next: {
        network: "devnet",
        plan: { owner: taker, side: quote.type === "put" ? "buy" : "sell", strike: quote.strike, size: quote.size, expiry: quote.expiry, premiumUsd: quote.premiumUsd, minPremiumBpsPerDay },
        priceNote: `Signed price $${quote.premiumUsd.toFixed(6)} is ${exactBps.toFixed(2)} bps of notional per day; the plan field is whole bps, so it uses ${minPremiumBpsPerDay} (rounded down, minimum 1). The exact signed price is honoured off-chain by the worker; the on-chain round auction sets the actual premium.`,
        note: "Create an Aspire plan with these parameters from the taker wallet (the requester signs). The keeper opens the round and the pool takes it while its caps allow. The signature proves the quote came from Aspire; the on-chain program does not check it yet.",
      },
    });
  });

  const acceptBody = (q: StoredQuote) => ({
    quote: q,
    next: {
      network: "devnet",
      plan: { side: q.legs[0].kind === "put" ? "buy" : "sell", strike: q.legs[0].strike, size: q.request.size, expiry: q.request.expiry },
      note: "Create an Aspire plan with these parameters (the requester signs). The keeper opens the round and the pool takes it while its caps allow. The round auction sets the final premium; this quote is Aspire's firm price for the package, honoured off-chain.",
    },
  });

  app.get("/rfq/:id", (c) => {
    const q = book.get(c.req.param("id"));
    return q ? c.json(q) : c.json({ error: "unknown quote id" }, 404);
  });

  app.post("/rfq/:id/accept", (c) => {
    const cur = book.get(c.req.param("id"));
    if (cur && cur.status === "live" && !cur.execution.onchain) return c.json({ error: `not executable: ${cur.execution.reason}`, quote: cur }, 409);
    const r = book.accept(c.req.param("id"));
    if (!r.ok) return c.json({ error: r.error }, r.code);
    return c.json(acceptBody(r.quote));
  });

  app.get("/summary", (c) => {
    const k = keeperOr503();
    if (!k) return c.json({ error: "hedge keeper not running" }, 503);
    return c.json({ text: riskSummary(k.risk, k.status()), at: now() });
  });

  return app;
}
