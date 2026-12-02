// Aspire quote (mirrors pool_take_round caps), summary honesty, and the /v1 routes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { quotePool, parseQuoteRequest } from "../src/aspire/quote.js";
import { riskSummary } from "../src/aspire/summary.js";
import { aspireRoutes } from "../src/http/aspire.js";
import type { PoolState } from "../src/chain/types.js";

const USD = 1_000_000n;
const NOW = 1_796_000_000;
const pool = (o: Partial<PoolState> = {}): PoolState => ({
  pubkey: "pool", paused: false, maxPremiumBpsOfNotional: 150, maxOpenNotional: 40n * USD, maxUtilizationBps: 5000, spendWindowSecs: 86400,
  spendWindowStart: NOW - 100, spendWindowCap: 2n * USD, spendWindowSpent: 0n, lendShares: 0n, reservedUsdc: 0n, reservedWsol: 0n, openNotional: 0n,
  usdcVault: 43n * USD, wsolVault: 347_602_904n, ...o,
});
const priced = (bidUsd: number, fairUsd = bidUsd * 1.2, iv = 0.6) => () => ({ ok: true, fairIv: iv, bidIv: iv * 0.9, bidPremium: bidUsd * 1e6, fairPremium: fairUsd * 1e6 } as any);
const req = { side: "put" as const, strike: 70, size: 0.3, expiry: NOW + 86400 };

test("parseQuoteRequest validates", () => {
  assert.deepEqual(parseQuoteRequest({ side: "put", strike: "70", size: "0.3", expiry: String(NOW) }), { side: "put", strike: 70, size: 0.3, expiry: NOW });
  assert.match(parseQuoteRequest({ side: "x" }) as string, /side/);
  assert.match(parseQuoteRequest({ side: "call", strike: "-1", size: "1", expiry: "1" }) as string, /strike/);
});

test("accepted put within caps: premium = bid, pool delta change = size × Δput (escrow is the pool's own WSOL)", () => {
  const q = quotePool(req, { spot: 72, nowSecs: NOW, pool: pool(), price: priced(0.1) });
  assert.equal(q.accepted, true, q.reasons.join());
  assert.equal(q.premiumUsd, 0.1);
  assert.ok(q.deltaPerUnit! < 0 && q.deltaPerUnit! > -0.5);
  assert.ok(Math.abs(q.poolDeltaChangeSol! - 0.3 * q.deltaPerUnit!) < 1e-12);
  assert.equal(q.hedgeChangeSol, -q.poolDeltaChangeSol!);
});

test("premium capped at max_premium_bps_of_notional", () => {
  const q = quotePool(req, { spot: 72, nowSecs: NOW, pool: pool(), price: priced(5) });
  assert.ok(q.capped);
  assert.ok(Math.abs(q.premiumUsd! - 70 * 0.3 * 0.015) < 1e-9);
});

test("rejects with reasons: not enough WSOL, open-notional cap, spend window, paused", () => {
  const big = quotePool({ ...req, size: 1 }, { spot: 72, nowSecs: NOW, pool: pool(), price: priced(0.1) });
  assert.equal(big.accepted, false);
  assert.ok(big.reasons.some((r) => r.includes("free WSOL")));
  assert.ok(big.reasons.some((r) => r.includes("open notional")));
  const spent = quotePool(req, { spot: 72, nowSecs: NOW, pool: pool({ spendWindowSpent: 1_950_000n }), price: priced(0.1) });
  assert.ok(spent.reasons.some((r) => r.includes("premium spend")));
  const reset = quotePool(req, { spot: 72, nowSecs: NOW + 90_000, pool: pool({ spendWindowSpent: 1_950_000n }), price: priced(0.1) });
  assert.ok(!reset.reasons.some((r) => r.includes("premium spend")), "window elapsed → spend resets");
  assert.ok(quotePool(req, { spot: 72, nowSecs: NOW, pool: pool({ paused: true }), price: priced(0.1) }).reasons.includes("pool is paused"));
  const nopx = quotePool(req, { spot: 72, nowSecs: NOW, pool: pool(), price: () => ({ ok: false, reason: "no venues", venues: [], rejected: [] }) });
  assert.equal(nopx.accepted, false);
});

const status = (o: any = {}) => ({
  mode: "simulated", venue: "phoenix-mainnet-prices", symbol: "SOL", mark: 72, oracle: 72, fundingRateAnnual: 0.08,
  position: { sizeSol: -0.35, entryPrice: 72, notionalUsd: 25 }, poolDeltaSol: 0.35, targetSol: -0.35, netDeltaSol: 0,
  config: { hedgeRatio: 1, bandSol: 0.05, maxNotionalUsd: 100, lotSol: 0.01, takerFee: 0.00035, dryRun: true },
  halted: false, haltReason: null, killSwitch: false,
  pnl: { poolPricePnlUsd: 2, hedgePricePnlUsd: -2, fundingUsd: 0.01, feesUsd: -0.01, hedgePnlUsd: -2, unhedgedPnlUsd: 2, hedgedPnlUsd: 0, premiumPaidUsd: 0 },
  fills: 1, startedAt: NOW * 1000, updatedAt: NOW * 1000, ...o,
}) as any;

test("summary says when hedging cost money and labels the simulation", () => {
  const t = riskSummary({ complete: true, deltaSol: 0.35, deltaUsd: 25, spot: 72, freeWsolSol: 0.35, wsolReceivableSol: 0, putLegsSol: 0, callLegsSol: 0, legs: [], warnings: [], at: NOW }, status());
  assert.match(t, /simulated at Phoenix mainnet prices/);
  assert.match(t, /Hedging has cost money so far/);
});

test("routes: 503 before the keeper exists, 400 on a bad quote, quote JSON otherwise", async () => {
  const app = aspireRoutes({ keeper: () => null, pool: async () => pool(), spot: async () => 72, price: priced(0.1) as any, now: () => NOW * 1000 });
  assert.equal((await app.request("/hedge/status")).status, 503);
  assert.equal((await app.request("/quote?side=nope")).status, 400);
  const r = await app.request(`/quote?side=put&strike=70&size=0.3&expiry=${NOW + 86400}`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.accepted, true);
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
});
