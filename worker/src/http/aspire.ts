// Aspire public API (docs/perps-hackathon/API.md): read-only GET routes, CORS open, no secret.
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { HedgeKeeper } from "../hedge/keeper.js";
import type { PoolState } from "../chain/types.js";
import type { PriceResult, PriceFailure } from "../pricer/consensus.js";
import { parseQuoteRequest, quotePool } from "../aspire/quote.js";
import { riskSummary } from "../aspire/summary.js";

export interface AspireDeps {
  keeper: () => HedgeKeeper | null;
  pool: () => Promise<PoolState | null>;
  /** Spot for quotes (Phoenix mark the keeper last saw, or a fresh read). */
  spot: () => Promise<number | null>;
  price: (type: "put" | "call", strike: number, expiryMs: number, size: number, quick: boolean, spot: number) => PriceResult | PriceFailure;
  now?: () => number;
}

const clampInt = (v: string | undefined, def: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : def;
};

export function aspireRoutes(d: AspireDeps) {
  const app = new Hono();
  const now = d.now ?? Date.now;
  app.use("*", cors({ origin: "*", allowMethods: ["GET"] }));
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

  app.get("/summary", (c) => {
    const k = keeperOr503();
    if (!k) return c.json({ error: "hedge keeper not running" }, 503);
    return c.json({ text: riskSummary(k.risk, k.status()), at: now() });
  });

  return app;
}
