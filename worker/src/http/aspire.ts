// Aspire public API (docs/perps-hackathon/API.md): read routes plus RFQ quotes, CORS open, no secret. Nothing here signs a transaction.
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { HedgeKeeper } from "../hedge/keeper.js";
import type { PoolState } from "../chain/types.js";
import type { PriceResult, PriceFailure } from "../pricer/consensus.js";
import { parseQuoteRequest, quotePool } from "../aspire/quote.js";
import { riskSummary } from "../aspire/summary.js";
import { parseRfqRequest, quoteRfq, type OptKind, type RfqRequest } from "../rfq/rfq.js";
import { RfqBook, type StoredQuote } from "../rfq/store.js";
import { BoardCache, BOARD_DEFAULT_SIZE, buildBoard, defaultBoardExpiry, listedExpiries, normalizeBoardSize } from "../rfq/board.js";

export interface AspireDeps {
  keeper: () => HedgeKeeper | null;
  pool: () => Promise<PoolState | null>;
  /** Spot for quotes (Phoenix mark the keeper last saw, or a fresh read). */
  spot: () => Promise<number | null>;
  price: (type: "put" | "call", strike: number, expiryMs: number, size: number, quick: boolean, spot: number) => PriceResult | PriceFailure;
  now?: () => number;
  rfq?: RfqBook;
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
    return {
      spot,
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

  // Standing board: indicative "sell to the pool" prices for one listed expiry, cached ~10 s and shared. Stores no quotes.
  // POST /board/take re-prices one cell and stores a fresh firm quote for the taker (like POST /rfq), then accepts it.
  const boards = new BoardCache(now);
  const listed = () => listedExpiries(now());
  const parseBoardInput = (expRaw: unknown, sizeRaw: unknown, nowMs: number): { expiry: number; size: number } | string => {
    const expiry = expRaw === undefined ? defaultBoardExpiry(nowMs) : Number(expRaw);
    if (!Number.isInteger(expiry) || expiry <= 0) return "expiry must be unix seconds";
    if (!listed().includes(expiry)) return `expiry must be a listed expiry: ${listed().join(", ")}`;
    const size = normalizeBoardSize(sizeRaw === undefined ? BOARD_DEFAULT_SIZE : Number(sizeRaw));
    if (size === null) return "size must be between 0.01 and 10 SOL";
    return { expiry, size };
  };
  const acceptBody = (q: StoredQuote) => ({
    quote: q,
    next: {
      network: "devnet",
      plan: { side: q.legs[0].kind === "put" ? "buy" : "sell", strike: q.legs[0].strike, size: q.request.size, expiry: q.request.expiry },
      note: "Create an Aspire plan with these parameters (the requester signs). The keeper opens the round and the pool takes it while its caps allow. The round auction sets the final premium; this quote is Aspire's firm price for the package, honoured off-chain.",
    },
  });

  app.get("/board", async (c) => {
    const inp = parseBoardInput(c.req.query("expiry"), c.req.query("size"), now());
    if (typeof inp === "string") return c.json({ error: inp }, 400);
    try {
      const board = await boards.get(inp.expiry, inp.size, async () => {
        const ctx = await rfqContext();
        if (!ctx) throw new Error("no spot price available");
        return buildBoard({ ...inp, spot: ctx.spot, nowMs: now() }, ctx.quote);
      });
      return c.json(board);
    } catch (e) {
      return c.json({ error: (e as Error).message }, 503);
    }
  });

  app.post("/board/take", async (c) => {
    const b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || typeof b !== "object") return c.json({ error: "body must be a JSON object" }, 400);
    const inp = parseBoardInput(b.expiry, b.size, now());
    if (typeof inp === "string") return c.json({ error: inp }, 400);
    const type = b.type, strike = Number(b.strike);
    if (type !== "put" && type !== "call") return c.json({ error: "type must be put or call" }, 400);
    if (!(strike > 0) || !Number.isFinite(strike)) return c.json({ error: "strike must be a positive number" }, 400);
    const ctx = await rfqContext();
    if (!ctx) return c.json({ error: "no spot price available" }, 503);
    const q = ctx.quote({ structure: "vanilla", type, strikes: [strike], expiry: inp.expiry, size: inp.size, direction: "sell" });
    if ("error" in q) return c.json({ error: q.error }, 422);
    if (!q.execution.onchain) return c.json({ error: `not executable: ${q.execution.reason}`, quote: q }, 409);
    const stored = book.add(q);
    const r = book.accept(stored.id);
    if (!r.ok) return c.json({ error: r.error }, r.code);
    return c.json(acceptBody(r.quote));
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
