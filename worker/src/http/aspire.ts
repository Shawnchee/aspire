// Aspire public API (docs/perps-hackathon/API.md): read routes plus RFQ quotes, CORS open, no secret. Nothing here signs a transaction.
import { addReservation, findReservation, replaceReservation } from "../rfq/reservations.js";
// A reserved fill whose plan the keeper never uses frees its liquidity this long after the quote expired.
const UNUSED_FILL_RELEASE_MS = 5 * 60_000;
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
import { BoardCache, BOARD_CACHE_MS, BOARD_DEFAULT_SIZE, BOARD_MAX_CACHED, BOARD_LIQUIDITY_USD, BOARD_MAX_DRIFT_BPS, BOARD_MIN_TAKE_SOL, BOARD_MAX_TAKE_SOL, BOARD_TAKER_SHARE_BPS, BOARD_WINDOW_SECS, BOARD_MAX_PREMIUM_BPS, buildBoard, listedExpiries, normalizeBoardSize, pickBestExpiry, type Board, type CellSigner } from "../rfq/board.js";
import { LiquidityLedger, bucketKey } from "../rfq/liquidity.js";
import { takeNotionalCents, takePremiumMicro } from "@aspire/shared/quote";
import { MESSAGE_FORMAT, SignedQuoteStore, clampTtlSecs, loadQuoteSigner, signedQuotaPerBoard, type QuoteSigner, type SignedQuoteBody } from "../rfq/signer.js";

export interface AspireDeps {
  keeper: () => HedgeKeeper | null;
  pool: () => Promise<PoolState | null>;
  /** Aspire's fee on premiums (Config.fee_bps). The program checks a plan's minimum against the premium NET of it. */
  feeBps?: () => number;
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
  /** Signed liquidity per strike, USD of notional (default 20; env BOARD_LIQUIDITY_USD). */
  liquidityUsd?: number;
  /** Rolling window a fill counts against its strike's liquidity, seconds (default 900). */
  liquidityWindowSecs?: number;
  /** Largest spot move since signing a take tolerates, bps (default 50). */
  maxDriftBps?: number;
  /** Smallest and largest single take, SOL (defaults 0.05 and 1). */
  minTakeSol?: number;
  maxTakeSol?: number;
  /** Largest share of one strike's liquidity a single wallet may hold, bps (default 5000). */
  takerShareBps?: number;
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
  const liquidityUsd = d.liquidityUsd ?? BOARD_LIQUIDITY_USD;
  const maxDriftBps = d.maxDriftBps ?? BOARD_MAX_DRIFT_BPS;
  const minTakeSol = d.minTakeSol ?? BOARD_MIN_TAKE_SOL;
  const maxTakeSol = d.maxTakeSol ?? BOARD_MAX_TAKE_SOL;
  const takerShareBps = d.takerShareBps ?? BOARD_TAKER_SHARE_BPS;
  const ledger = new LiquidityLedger(now, (d.liquidityWindowSecs ?? BOARD_WINDOW_SECS) * 1000, Math.round(liquidityUsd * 100));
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
    // What the pool can still absorb that the chain cannot show yet: its own caps minus fills reserved here but not yet on-chain.
    const headroom = () => {
      const pend = ledger.pending();
      if (!pool) return { notionalUsd: Infinity, premiumUsd: Infinity };
      const windowOpen = nowSecs < pool.spendWindowStart + pool.spendWindowSecs;
      const spent = windowOpen ? Number(pool.spendWindowSpent) : 0;
      return {
        notionalUsd: (Number(pool.maxOpenNotional) - Number(pool.openNotional)) / 1e6 - pend.notionalCents / 100,
        premiumUsd: (Number(pool.spendWindowCap) - spent - pend.premiumMicro) / 1e6,
      };
    };
    return {
      spot, poolCheck, headroom,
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

  // ---------------- Standing board: signed liquidity, priced by Aspire, filled by many takers ----------------
  // GET /board prices one listed expiry and signs, for every strike the pool would take, ONE price per SOL plus a liquidity cap
  // (default 20 USDC of notional per strike). Any number of takers can fill it at any whole-lot size (min 0.05, max 1 SOL per take)
  // until the strike's bucket is used. Re-signed every 30 s per expiry; older quotes stay takeable until their own validUntil but
  // all signatures for a strike drain the same bucket (liquidity.ts). Signed quotes live in their own bounded store.
  // POST /board/take honours a signed quote at its signed price: it verifies the signature and expiry, then re-checks only spot drift
  // and the pool's capacity. It never re-prices. Everything after the last await is synchronous, so two takes cannot both use the last liquidity.
  const signer = d.signer ?? loadQuoteSigner(undefined).signer;
  const ttlMs = clampTtlSecs(d.quoteTtlSecs) * 1000;
  const perBoardQuota = signedQuotaPerBoard(ttlMs / 1000);
  const signed = d.signedQuotes ?? new SignedQuoteStore(now, perBoardQuota * 24, perBoardQuota);
  const boards = new BoardCache(now);
  const lastSigned = new Map<number, number>();
  const bestCache = new Map<number, { at: number; res: ReturnType<typeof pickBestExpiry> & { size: number; byExpiry: { expiry: number; accepted: number; total: number }[] } }>();
  const listed = () => listedExpiries(now());
  const signCell: CellSigner = (cell) => {
    const { quote, signature } = signer.signQuote({ ...cell, validUntil: now() + ttlMs });
    const r = signed.add(quote, signature, String(cell.expiry));
    return r.ok ? { quote, signature } : { error: r.reason };
  };
  const cents = (usdAmount: number) => Math.round(usdAmount * 100);
  const bucketOf = (expiry: number, type: OptKind, strike: number) => bucketKey(expiry, type, cents(strike));
  /** USD of notional takeable at a strike now: its bucket, clamped by the pool's own headroom (and nothing if its spend window is used). */
  const remainingFor = (expiry: number, h: { notionalUsd: number; premiumUsd: number }) => (type: OptKind, strike: number) =>
    h.premiumUsd <= 0 ? 0 : Math.max(0, Math.min(ledger.remainingCents(bucketOf(expiry, type, strike)) / 100, h.notionalUsd));
  const takeLimiter = new SlidingLimiter(d.takePerIpPerMinute ?? 10, 60_000, now);
  const takeGlobalLimiter = new SlidingLimiter(d.takeGlobalPerMinute ?? 30, 60_000, now);
  const validWallet = (v: unknown): v is string => {
    if (typeof v !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v)) return false;
    try { return utils.bytes.bs58.decode(v).length === 32; } catch { return false; }
  };
  const parseSize = (raw: unknown): number | string => normalizeBoardSize(raw === undefined ? BOARD_DEFAULT_SIZE : Number(raw)) ?? "size must be between 0.01 and 10 SOL";

  /** Pricing-only scan (nothing signed or stored) at a reference size: how many cells the pool would take per listed expiry. */
  async function bestExpiry(size: number) {
    const hit = bestCache.get(size);
    if (hit && now() - hit.at < BOARD_CACHE_MS) return hit.res;
    const ctx = await rfqContext();
    if (!ctx) throw new Error("no spot price available");
    const h = ctx.headroom();
    const byExpiry = listed().map((expiry) => {
      const b = buildBoard({ expiry, spot: ctx.spot, nowMs: now(), minSize: size, maxTake: size, capUsd: liquidityUsd, maxDriftBps, remainingUsd: remainingFor(expiry, h) }, ctx.quote);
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
    try {
      const expRaw = c.req.query("expiry");
      const expiry = expRaw === undefined ? (await bestExpiry(BOARD_DEFAULT_SIZE)).expiry : Number(expRaw);
      if (!Number.isInteger(expiry) || expiry <= 0) return c.json({ error: "expiry must be unix seconds" }, 400);
      if (!listed().includes(expiry)) return c.json({ error: `expiry must be a listed expiry: ${listed().join(", ")}` }, 400);
      const board = await boards.get(expiry, async () => {
        const ctx = await rfqContext();
        if (!ctx) throw new Error("no spot price available");
        let unsignedReason: string | undefined;
        if (now() - (lastSigned.get(expiry) ?? -Infinity) < BOARD_CACHE_MS) unsignedReason = "this board was signed less than 30 s ago; the next set of quotes is signed shortly";
        else { lastSigned.set(expiry, now()); if (lastSigned.size > 64) lastSigned.delete(lastSigned.keys().next().value!); }
        return buildBoard(
          { expiry, spot: ctx.spot, nowMs: now(), signer: signer.publicKey, minSize: minTakeSol, maxTake: maxTakeSol, capUsd: liquidityUsd, maxDriftBps, remainingUsd: remainingFor(expiry, ctx.headroom()), ...(unsignedReason ? { unsignedReason } : {}) },
          ctx.quote, unsignedReason ? undefined : signCell,
        );
      });
      // The cached board is shared; show each strike's liquidity as it is right now (a copy: never mutate the cache).
      const live = (cells: Board["puts"]) => cells.map((x) => ({ ...x, remainingUsd: Math.min(x.remainingUsd, ledger.remainingCents(bucketOf(expiry, x.type, x.strike)) / 100) }));
      return c.json({ ...board, puts: live(board.puts), calls: live(board.calls) });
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
    const b = (await c.req.json().catch(() => null)) as { quote?: Record<string, unknown>; signature?: unknown; taker?: unknown; size?: unknown } | null;
    const q = b?.quote, sig = b?.signature;
    const bad = (m: string) => c.json({ error: m }, 400);
    if (!b || typeof b !== "object" || !q || typeof q !== "object" || typeof sig !== "string" || !sig || sig.length > 200 || typeof b.size !== "number") return bad("body must be { quote, signature, taker, size }");
    if (!validWallet(b.taker)) return bad("taker must be a base58 Solana public key (the wallet that will create the plan)");
    const taker = b.taker;
    const lots = Math.round(b.size * 100);
    if (!Number.isSafeInteger(lots) || lots <= 0 || lots / 100 !== b.size) return bad("size must be a whole number of 0.01-SOL lots");
    const size = lots / 100;
    // Canonical-form and signature check in one: a quote that is not exactly what we sign never verifies.
    if (!signer.verifyQuote(q as unknown as SignedQuoteBody, sig)) return c.json({ error: "bad signature: this quote was not signed by Aspire's quote key, or a field was changed or is not canonical" }, 401);
    const st = typeof q.quoteId === "string" ? signed.get(q.quoteId) : undefined;
    if (!st || st.signature !== sig) return c.json({ error: "unknown quote id: not issued by this worker (or already evicted)" }, 404);
    // From here on only the STORED quote is used. Every submitted field must equal it exactly.
    const quote = st.quote;
    for (const k of Object.keys(quote) as (keyof SignedQuoteBody)[]) if (q[k] !== quote[k]) return c.json({ error: `quote field ${k} does not match the issued quote` }, 401);
    if (now() >= quote.validUntil) return c.json({ error: "quote expired; fetch the board again" }, 410);
    if (size < Math.max(quote.minSize, minTakeSol) || size > Math.min(quote.maxSize, maxTakeSol)) return bad(`size must be between ${Math.max(quote.minSize, minTakeSol)} and ${Math.min(quote.maxSize, maxTakeSol)} SOL for this quote`);
    // Capacity only: caps can change after signing. The signed price is never re-priced.
    const ctx = await rfqContext();
    if (!ctx) return c.json({ error: "no spot price available" }, 503);

    // ---- FULLY SYNCHRONOUS from here: no await, so the checks and the reservation below are one atomic step. ----
    if (now() >= quote.validUntil) return c.json({ error: "quote expired; fetch the board again" }, 410);
    if (Math.abs(ctx.spot - quote.spotAtSign) * 10_000 > maxDriftBps * quote.spotAtSign) {
      const bps = Math.round((Math.abs(ctx.spot - quote.spotAtSign) / quote.spotAtSign) * 10_000);
      return c.json({ error: `SOL moved ${bps} bps since this quote was signed (limit ${maxDriftBps}); fetch the board again` }, 409);
    }
    // A retry from the same wallet for the same option, expiry and size (its first transaction failed) replaces the older take.
    // Same strike and size means the same notional, so its fill is credited in the checks below, and the old take is only
    // replaced once every check has passed (right before the new reservation), never on a refused retry.
    const prior = findReservation(taker, quote.type, quote.strike, size, now(), quote.expiry);
    const priorFill = prior?.fillId !== undefined ? ledger.liveFill(prior.fillId) : undefined; // credit only liquidity that is still held
    const strikeCents = cents(quote.strike);
    const cap = ctx.poolCheck(quote.type, quote.strike, size, quote.expiry);
    if (!cap.accepted) return c.json({ error: `the pool cannot take this now: ${cap.reasons.join("; ")}`, reasons: cap.reasons }, 409);
    const premiumMicro = takePremiumMicro(Math.round(quote.pricePerSolUsd * 1e6), lots);
    if (!(premiumMicro > 0)) return c.json({ error: "premium rounds to zero at this size; take more" }, 409);
    if (premiumMicro > Math.floor((strikeCents * lots * BOARD_MAX_PREMIUM_BPS) / 100)) return c.json({ error: "premium is above the pool's cap for this size" }, 409);
    if (cap.premiumUsd === null || premiumMicro > Math.round(cap.premiumUsd * 1e6) + 1) return c.json({ error: "the pool's own price is now below the signed price; fetch the board again" }, 409);
    const notionalCents = takeNotionalCents(strikeCents, lots);
    const h = ctx.headroom();
    const credit = priorFill?.notionalCents ?? 0, creditPremium = priorFill?.premiumMicro ?? 0; // the older take this one replaces
    if ((notionalCents - credit) / 100 > h.notionalUsd + 1e-9) return c.json({ error: "the pool has no room left for this size now" }, 409);
    if ((premiumMicro - creditPremium) / 1e6 > h.premiumUsd + 1e-9) return c.json({ error: "the pool's premium spend limit leaves no room for this size now" }, 409);
    const bucket = bucketOf(quote.expiry, quote.type, quote.strike);
    if (ledger.takerCents(bucket, taker) - credit + notionalCents > Math.floor((ledger.capCents * takerShareBps) / 10_000)) return c.json({ error: `one wallet may take at most ${takerShareBps / 100}% of a strike's liquidity` }, 409);
    if (prior) replaceReservation(taker, quote.type, quote.strike, size, quote.expiry, now()); // every check passed: free the old fill
    const fillId = ledger.reserve(bucket, taker, notionalCents, premiumMicro, quote.validUntil + UNUSED_FILL_RELEASE_MS);
    if (fillId === null) return c.json({ error: "liquidity used: this strike has no room for this size left", remainingUsd: ledger.remainingCents(bucket) / 100 }, 409);
    const takenAt = now();
    addReservation({ taker, type: quote.type, strike: quote.strike, size, expiry: quote.expiry, premiumUsd: premiumMicro / 1e6, premiumMicro, validUntil: quote.validUntil, takenAt, fillId, onUse: () => ledger.confirm(fillId), onReplace: () => ledger.release(fillId) });
    // The program's plan states a minimum premium as whole bps of notional per day (u16), so it cannot encode an exact USD price.
    // Round DOWN so the plan never demands more than the signed price; the worker honours the exact signed premium off-chain and
    // the on-chain round auction sets the actual premium.
    const premiumUsd = premiumMicro / 1e6;
    const notional = quote.strike * size;
    const days = Math.max((quote.expiry - Math.floor(now() / 1000)) / 86_400, 1e-6);
    // The program compares premium × (1 − fee) with the plan minimum (math::premium_meets_min), so state the minimum on the net premium.
    const feeBps = d.feeBps?.() ?? 1000;
    const exactBps = ((premiumUsd * (10_000 - feeBps)) / 10_000 / notional / days) * 10_000;
    const minPremiumBpsPerDay = Math.min(65_535, Math.max(1, Math.floor(exactBps)));
    return c.json({
      quote, signature: st.signature, taker, takenAt, size, premiumUsd, remainingUsd: ledger.remainingCents(bucket) / 100,
      next: {
        network: "devnet",
        plan: { owner: taker, side: quote.type === "put" ? "buy" : "sell", strike: quote.strike, size, expiry: quote.expiry, premiumUsd, minPremiumBpsPerDay },
        priceNote: `Signed price $${quote.pricePerSolUsd.toFixed(6)} per SOL gives $${premiumUsd.toFixed(6)} for ${size} SOL, ${exactBps.toFixed(2)} bps of notional per day; the plan field is whole bps, so it uses ${minPremiumBpsPerDay} (rounded down, minimum 1). The exact signed price is honoured off-chain by the worker; the on-chain round auction sets the actual premium.`,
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
