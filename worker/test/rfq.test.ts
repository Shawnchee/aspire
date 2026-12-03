// Aspire RFQ: structures, payoffs, pricing spread, hedge sizing, execution honesty, quote book TTL and routes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRfqRequest, quoteRfq, structureLegs, payoffAnalytics, hedgeFor, type RfqRequest, type RfqQuote } from "../src/rfq/rfq.js";
import { RfqBook } from "../src/rfq/store.js";
import { aspireRoutes } from "../src/http/aspire.js";
import type { PoolState } from "../src/chain/types.js";

const NOW = 1_796_000_000;
const EXP = NOW + 7 * 86400;
const market = { mark: 72, takerFee: 0.00035, lotSol: 0.01, maxNotionalUsd: 100 };
const flatIv = () => ({ fairIv: 0.6, bidIv: 0.54 });
const deps = (o: any = {}) => ({ spot: 72, nowSecs: NOW, ivs: flatIv, market, ...o });
const rq = (o: Partial<RfqRequest>): RfqRequest => ({ structure: "vanilla", type: "call", strikes: [72], expiry: EXP, size: 1, direction: "buy", ...o });
const ok = (q: RfqQuote | { error: string }) => { if ("error" in q) throw new Error(q.error); return q; };

test("parseRfqRequest validates structure, strike count, order, fly wings", () => {
  assert.equal(typeof parseRfqRequest({ structure: "butterfly", type: "call", strikes: [70, 72, 74], expiry: EXP, size: 1 }), "object");
  assert.match(parseRfqRequest({ structure: "strangle" }) as string, /structure/);
  assert.match(parseRfqRequest({ structure: "vertical", type: "put", strikes: [70], expiry: EXP, size: 1 }) as string, /2 positive strikes/);
  assert.match(parseRfqRequest({ structure: "condor", type: "call", strikes: [70, 69, 74, 76], expiry: EXP, size: 1 }) as string, /ascending/);
  assert.match(parseRfqRequest({ structure: "butterfly", type: "call", strikes: [70, 72, 75], expiry: EXP, size: 1 }) as string, /wings/);
  assert.match(parseRfqRequest({ structure: "vanilla", strikes: [70], expiry: EXP, size: 1 }) as string, /type/);
  assert.equal((parseRfqRequest({ structure: "iron_condor", strikes: [66, 69, 75, 78], expiry: EXP, size: 1 }) as RfqRequest).direction, "buy");
});

test("legs: spreads, fly, condor, iron condor; sell flips every sign", () => {
  assert.deepEqual(structureLegs(rq({ structure: "vertical", type: "call", strikes: [70, 75] })).map((l) => l.qty), [1, -1]);
  assert.deepEqual(structureLegs(rq({ structure: "vertical", type: "put", strikes: [65, 70] })).map((l) => l.qty), [-1, 1]);
  assert.deepEqual(structureLegs(rq({ structure: "butterfly", strikes: [70, 72, 74] })).map((l) => l.qty), [1, -2, 1]);
  assert.deepEqual(structureLegs(rq({ structure: "condor", strikes: [66, 69, 75, 78] })).map((l) => l.qty), [1, -1, -1, 1]);
  assert.deepEqual(structureLegs(rq({ structure: "iron_condor", type: undefined, strikes: [66, 69, 75, 78] })).map((l) => `${l.kind}${l.qty}`), ["put1", "put-1", "call-1", "call1"]);
  assert.deepEqual(structureLegs(rq({ structure: "butterfly", strikes: [70, 72, 74], direction: "sell" })).map((l) => l.qty), [-1, 2, -1]);
});

test("payoff: long call unbounded gain, call spread bounded, fly peak at body, iron condor credit", () => {
  const call = payoffAnalytics([{ kind: "call", strike: 72, qty: 1 }], 1, 2);
  assert.deepEqual([call.maxGainUsd, call.maxLossUsd, call.breakevens], [null, 2, [74]]);
  const short = payoffAnalytics([{ kind: "call", strike: 72, qty: -1 }], 1, -2);
  assert.deepEqual([short.maxGainUsd, short.maxLossUsd], [2, null]);
  const spread = payoffAnalytics([{ kind: "call", strike: 70, qty: 1 }, { kind: "call", strike: 75, qty: -1 }], 2, 4);
  assert.deepEqual([spread.maxGainUsd, spread.maxLossUsd, spread.breakevens], [6, 4, [72]]);
  const fly = payoffAnalytics([{ kind: "call", strike: 70, qty: 1 }, { kind: "call", strike: 72, qty: -2 }, { kind: "call", strike: 74, qty: 1 }], 1, 0.5);
  assert.deepEqual([fly.maxGainUsd, fly.maxLossUsd, fly.breakevens], [1.5, 0.5, [70.5, 73.5]]);
  const ic = payoffAnalytics([{ kind: "put", strike: 66, qty: 1 }, { kind: "put", strike: 69, qty: -1 }, { kind: "call", strike: 75, qty: -1 }, { kind: "call", strike: 78, qty: 1 }], 1, -1);
  assert.deepEqual([ic.maxGainUsd, ic.maxLossUsd, ic.breakevens], [1, 2, [68, 76]]);
});

test("pricing: requester pays ask on long legs, receives bid on short legs (net premium > fair for a debit)", () => {
  const q = ok(quoteRfq(rq({ structure: "vertical", type: "call", strikes: [72, 76] }), deps()));
  const [lng, sht] = q.legs;
  assert.equal(lng.side, "long");
  assert.ok(Math.abs(lng.iv - 0.66) < 1e-12, "ask IV = fair + (fair − bid)");
  assert.equal(sht.iv, 0.54);
  assert.ok(q.netPremiumUsd > q.fairNetPremiumUsd && q.netPremiumUsd > 0);
  assert.ok(q.maxLossUsd! > 0 && q.maxGainUsd! > 0 && q.maxGainUsd! + q.maxLossUsd! - 4 < 1e-9, "spread width = gain + loss");
  const credit = ok(quoteRfq(rq({ structure: "iron_condor", type: undefined, strikes: [64, 68, 76, 80] }), deps()));
  assert.ok(credit.netPremiumUsd < 0, "iron condor as listed is a credit");
});

test("risk: Aspire takes the other side; hedge offsets it in 0.01 SOL lots, capped at $100", () => {
  const q = ok(quoteRfq(rq({ structure: "vanilla", type: "call", strikes: [72], size: 1 }), deps()));
  assert.ok(q.requesterDeltaSol > 0.4 && q.requesterDeltaSol < 0.6);
  assert.equal(q.aspireDeltaChangeSol, -q.requesterDeltaSol);
  assert.ok(q.hedge.perpSol > 0 && Math.abs(q.hedge.perpSol - q.requesterDeltaSol) < 0.01);
  assert.ok(Math.abs(q.hedge.feeUsd - q.hedge.notionalUsd * 0.00035) < 1e-12);
  const big = hedgeFor(-10, market);
  assert.deepEqual([big.capped, big.lots, big.perpSol], [true, 138, 1.38]);
  const fly = ok(quoteRfq(rq({ structure: "butterfly", strikes: [68, 72, 76] }), deps()));
  assert.ok(Math.abs(fly.requesterDeltaSol) < 0.1, "ATM fly is near delta-neutral");
});

test("execution: only a vanilla the requester sells can go on-chain, and only if the pool would take it", () => {
  const take = () => ({ accepted: true, premiumUsd: 0.5, reasons: [] });
  const sellPut = ok(quoteRfq(rq({ type: "put", strikes: [70], size: 0.1, direction: "sell" }), deps({ poolCheck: take })));
  assert.deepEqual([sellPut.execution.onchain, sellPut.execution.network], [true, "devnet"]);
  const refused = ok(quoteRfq(rq({ type: "put", strikes: [70], size: 5, direction: "sell" }), deps({ poolCheck: () => ({ accepted: false, premiumUsd: null, reasons: ["open notional cap"] }) })));
  assert.equal(refused.execution.onchain, false);
  assert.match(refused.execution.reason, /open notional/);
  const buyCall = ok(quoteRfq(rq({}), deps({ poolCheck: take })));
  assert.equal(buyCall.execution.onchain, false);
  const fly = ok(quoteRfq(rq({ structure: "butterfly", strikes: [68, 72, 76] }), deps({ poolCheck: take })));
  assert.match(fly.execution.reason, /quote and risk only/);
  assert.deepEqual(quoteRfq(rq({}), deps({ ivs: () => null })), { error: "pricer cannot price the call 72 leg" });
  assert.deepEqual(quoteRfq(rq({}), deps({ ivs: () => ({ reason: "need ≥2 venues, have 1" }) })), { error: "pricer cannot price the call 72 leg: need ≥2 venues, have 1" });
  assert.deepEqual(quoteRfq(rq({ expiry: NOW - 1 }), deps()), { error: "expiry is in the past" });
});

test("pricing: refuses a quote where the summed bid/ask leaves the requester no way to win", () => {
  // Very wide vols (bid 0.6 vs fair 1.4) on a narrow sold fly: the requester would pay to sell it.
  const wide = () => ({ fairIv: 1.4, bidIv: 0.6 });
  const q = quoteRfq(rq({ structure: "butterfly", strikes: [70, 72, 74], direction: "sell" }), deps({ ivs: wide }));
  assert.ok("error" in q && /no fair two-sided quote/.test(q.error));
  const normal = ok(quoteRfq(rq({ structure: "butterfly", strikes: [68, 72, 76], direction: "sell" }), deps()));
  assert.ok(normal.maxGainUsd! > 0 && normal.netPremiumUsd < 0, "a normal sold fly is a credit with positive max gain");
});

test("quote book: live → expired after TTL; accept once", () => {
  let t = NOW * 1000;
  const book = new RfqBook(() => t, 30);
  const q = ok(quoteRfq(rq({}), deps()));
  const a = book.add(q);
  assert.equal(book.get(a.id)!.status, "live");
  assert.equal(book.accept(a.id).ok, true);
  assert.deepEqual(book.accept(a.id), { ok: false, code: 409, error: "quote already accepted" });
  const b = book.add(q);
  t += 31_000;
  assert.equal(book.get(b.id)!.status, "expired");
  assert.equal((book.accept(b.id) as any).code, 410);
  assert.equal((book.accept("nope") as any).code, 404);
});

const USD = 1_000_000n;
const pool: PoolState = {
  pubkey: "pool", paused: false, maxPremiumBpsOfNotional: 150, maxOpenNotional: 40n * USD, maxUtilizationBps: 5000, spendWindowSecs: 86400,
  spendWindowStart: NOW - 100, spendWindowCap: 2n * USD, spendWindowSpent: 0n, lendShares: 0n, reservedUsdc: 0n, reservedWsol: 0n, openNotional: 0n,
  usdcVault: 43n * USD, wsolVault: 347_602_904n,
};

test("routes: POST /rfq quotes, GET /rfq/:id reads, accept refuses quote-only structures and executes a pool-takeable sell", async () => {
  const app = aspireRoutes({
    keeper: () => null, pool: async () => pool, spot: async () => 72, now: () => NOW * 1000,
    price: () => ({ ok: true, fairIv: 0.6, bidIv: 0.54, bidPremium: 50_000, fairPremium: 60_000 } as any),
  });
  const post = (path: string, body?: unknown) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const bad = await post("/rfq", { structure: "nope" });
  assert.equal(bad.status, 400);
  const fly = await (await post("/rfq", { structure: "butterfly", type: "call", strikes: [68, 72, 76], expiry: EXP, size: 0.5 })).json();
  assert.equal(fly.status, "live");
  assert.equal(fly.legs.length, 3);
  assert.equal((await app.request(`/rfq/${fly.id}`)).status, 200);
  assert.equal((await post(`/rfq/${fly.id}/accept`)).status, 409);
  const put = await (await post("/rfq", { structure: "vanilla", type: "put", strikes: [70], expiry: EXP, size: 0.1, direction: "sell" })).json();
  assert.equal(put.execution.onchain, true, put.execution.reason);
  const acc = await post(`/rfq/${put.id}/accept`);
  assert.equal(acc.status, 200);
  const body = await acc.json();
  assert.deepEqual(body.next.plan, { side: "buy", strike: 70, size: 0.1, expiry: EXP });
  assert.equal((await app.request("/rfq/unknown")).status, 404);
});
