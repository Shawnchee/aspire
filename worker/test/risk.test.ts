// Aspire risk engine: Black delta, pool net delta from vaults + live legs + receivables, hedge target.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blackDelta } from "../src/risk/greeks.js";
import { blackPrice, YEAR_SECS } from "../src/pricer/bs.js";
import { poolDelta, hedgeTarget, type RiskInput } from "../src/risk/delta.js";
import type { EpochState, PoolState, RoundState } from "../src/chain/types.js";

const NOW = 1_796_000_000;
const SOL = 1_000_000_000n;
const USD = 1_000_000n;
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} !≈ ${b}`);

function pool(over: Partial<PoolState> = {}): PoolState {
  return {
    pubkey: "pool", paused: false, maxPremiumBpsOfNotional: 150, maxOpenNotional: 40n * USD, maxUtilizationBps: 5000,
    spendWindowSecs: 86400, spendWindowStart: 0, spendWindowCap: 2n * USD, spendWindowSpent: 0n,
    lendShares: 0n, reservedUsdc: 0n, reservedWsol: 0n, openNotional: 0n, usdcVault: 40n * USD, wsolVault: 0n, ...over,
  };
}
let n = 0;
function round(kind: "Put" | "Call", strikeUsd: number, sizeSol: number, over: Partial<RoundState> = {}): RoundState {
  const strike = BigInt(Math.round(strikeUsd * 1e6));
  const size = BigInt(Math.round(sizeSol * 1e9));
  return {
    pubkey: `r${++n}`, plan: "plan", asset: "SOL", kind, strike, size, notional: (strike * size) / SOL, epoch: "ep",
    expiry: NOW + 7 * 86400, auctionStart: NOW - 600, auctionSecs: 300, poolDelaySecs: 60, rentPayer: "k",
    premiumStart: 0n, premiumFloor: 0n, spotAtOpen: 0n, maker: "pool", makerIsPool: true, premiumPaid: 0n, feePaid: 0n,
    exercised: 0, settlePrice: 0n, memoHash: "", status: "Live", ...over,
  };
}
const epoch = (over: Partial<EpochState> = {}): EpochState => ({
  pubkey: "ep", asset: "SOL", kind: "std" as any, expiry: NOW + 7 * 86400, nBuckets: 10, bucketSecs: 60, bucketToleranceSecs: 5,
  samples: [], sampleMask: 0, settlePrice: 0n, status: "Open", ...over,
});
const input = (rounds: RoundState[], p: PoolState, spot = 72, iv = 0.6, epochs: EpochState[] = [epoch()]): RiskInput => ({
  snapshot: { now: NOW, rounds, epochs, pool: p }, spot, iv: () => iv,
});

test("blackDelta matches a finite-difference of blackPrice and put-call parity", () => {
  const T = 7 / 365, s = 0.6;
  for (const K of [60, 72, 85]) {
    for (const type of ["put", "call"] as const) {
      const h = 1e-3;
      const fd = (blackPrice(type, 72 + h, K, T, s) - blackPrice(type, 72 - h, K, T, s)) / (2 * h);
      near(blackDelta(type, 72, K, T, s), fd, 1e-5);
    }
    near(blackDelta("call", 72, K, T, s) - blackDelta("put", 72, K, T, s), 1);
  }
  assert.equal(blackDelta("put", 70, 72, 0, 0.6), -1);
  assert.equal(blackDelta("put", 72, 72, 0, 0.6), 0); // program rule: put exercises only if px < K
  assert.equal(blackDelta("call", 72, 72, 0, 0.6), 0);
});

test("free WSOL only: delta equals vault SOL", () => {
  const d = poolDelta(input([], pool({ wsolVault: 347_602_904n })));
  assert.ok(d.complete);
  near(d.deltaSol, 0.347602904);
  near(d.deltaUsd, 0.347602904 * 72);
});

test("live pool put: escrowed WSOL plus long put = size × N(d1); ITM < OTM", () => {
  const T = 7 / 365;
  for (const K of [65, 80]) { // OTM, ITM
    const r = round("Put", K, 0.5);
    const d = poolDelta(input([r], pool({ reservedWsol: r.size })));
    assert.ok(d.complete);
    near(d.deltaSol, 0.5 * (1 + blackDelta("put", 72, K, T, 0.6)), 1e-4);
    assert.equal(d.wsolReceivableSol, 0);
  }
  const otm = poolDelta(input([round("Put", 65, 0.5)], pool({ reservedWsol: SOL / 2n }))).deltaSol;
  const itm = poolDelta(input([round("Put", 80, 0.5)], pool({ reservedWsol: SOL / 2n }))).deltaSol;
  assert.ok(itm < otm, "deep ITM long put cancels more of the escrowed WSOL");
  assert.ok(otm > 0.4 && otm < 0.5);
});

test("live pool call: only the call delta (escrow is USDC)", () => {
  const r = round("Call", 80, 0.5);
  const d = poolDelta(input([r], pool({ reservedUsdc: r.notional })));
  near(d.deltaSol, 0.5 * blackDelta("call", 72, 80, 7 / 365, 0.6), 1e-4);
  near(d.callLegsSol, d.deltaSol);
});

test("mixed book: vault + put + call + exercised-call receivable add up", () => {
  const p1 = round("Put", 70, 0.3), c1 = round("Call", 76, 0.2);
  const receivable = SOL / 10n; // 0.1 SOL owed to the pool from an exercised call
  const d = poolDelta(input([p1, c1], pool({ wsolVault: SOL / 4n, reservedWsol: p1.size + receivable, reservedUsdc: c1.notional })));
  assert.ok(d.complete);
  near(d.wsolReceivableSol, 0.1);
  near(d.freeWsolSol, 0.25);
  near(d.deltaSol, 0.25 + 0.1 + d.putLegsSol + d.callLegsSol);
  assert.equal(d.legs.length, 2);
});

test("ignores rounds the pool doesn't hold and rounds not Live", () => {
  const rs = [round("Put", 70, 1, { makerIsPool: false, maker: "m1" }), round("Put", 70, 1, { status: "Auction", maker: null }), round("Put", 70, 1, { status: "Resolved" })];
  const d = poolDelta(input(rs, pool()));
  assert.equal(d.legs.length, 0);
  assert.equal(d.deltaSol, 0);
});

test("expired leg uses the resolved epoch's settle price; unresolved falls back to spot with a warning", () => {
  const past = { expiry: NOW - 60 };
  const put = round("Put", 72, 1, past);
  // settled at 70 < 72 → exercised → escrowed WSOL goes to the user → delta 0
  const settled = poolDelta(input([put], pool({ reservedWsol: put.size }), 75, 0.6, [epoch({ status: "Resolved", settlePrice: 70n * USD, expiry: NOW - 60 })]));
  near(settled.deltaSol, 0);
  assert.equal(settled.legs[0].basis, "settle_price");
  // unresolved, spot 75 > 72 → not exercised at spot → keeps the WSOL → delta 1
  const pending = poolDelta(input([put], pool({ reservedWsol: put.size }), 75, 0.6, [epoch({ status: "Sampling", expiry: NOW - 60 })]));
  near(pending.deltaSol, 1);
  assert.equal(pending.legs[0].basis, "spot_intrinsic");
  assert.ok(pending.warnings.some((w) => w.includes("awaiting settlement")));
  assert.ok(pending.complete);
});

test("missing IV or spot or pool → incomplete (keeper must not trade)", () => {
  const r = round("Put", 70, 0.5);
  const noIv = poolDelta({ snapshot: { now: NOW, rounds: [r], epochs: [epoch()], pool: pool({ reservedWsol: r.size }) }, spot: 72, iv: () => undefined });
  assert.equal(noIv.complete, false);
  assert.equal(poolDelta(input([], pool(), 0)).complete, false);
  assert.equal(poolDelta({ ...input([], pool()), snapshot: { now: NOW, rounds: [], epochs: [], pool: null } }).complete, false);
});

test("hedge target: opposite sign, ratio and scale applied, clamped to max notional", () => {
  const t = hedgeTarget({ deltaSol: 0.5, spot: 72 }, { hedgeRatio: 1, scale: 1, maxNotionalUsd: 100 });
  near(t.targetSol, -0.5);
  assert.equal(t.capped, false);
  const big = hedgeTarget({ deltaSol: 5, spot: 72 }, { hedgeRatio: 1, scale: 1, maxNotionalUsd: 100 });
  near(big.targetSol, -100 / 72);
  assert.ok(big.capped);
  near(hedgeTarget({ deltaSol: -0.4, spot: 72 }, { hedgeRatio: 0.5, scale: 2, maxNotionalUsd: 100 }).targetSol, 0.4);
  assert.equal(hedgeTarget({ deltaSol: 0, spot: 72 }, { hedgeRatio: 1, scale: 1, maxNotionalUsd: 100 }).targetSol, 0);
});

test("T is measured from snapshot.now to round expiry", () => {
  const r = round("Put", 72, 1, { expiry: NOW + YEAR_SECS / 365 });
  const d = poolDelta(input([r], pool({ reservedWsol: r.size })));
  near(d.legs[0].tYears, 1 / 365, 1e-9);
});

test("phoenix positionUnits: prefers basePositionUnits, else lots × lot size (signed)", async () => {
  const { positionUnits } = await import("../src/phoenix/client.js");
  assert.equal(positionUnits({ basePositionLots: "-35", basePositionUnits: "-0.35" }, 0.01), -0.35);
  near(positionUnits({ basePositionLots: "-35" }, 0.01), -0.35);
  near(positionUnits({ basePositionLots: "120" }, 0.01), 1.2);
});
