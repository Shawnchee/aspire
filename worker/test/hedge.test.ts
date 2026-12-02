// Aspire hedge: simulated broker accounting and the keeper's band / cap / halt / kill-switch rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFill, accrueFunding, emptyBroker, unrealizedUsd } from "../src/hedge/sim-broker.js";
import { HedgeKeeper } from "../src/hedge/keeper.js";
import { MemoryLedgerStore } from "../src/hedge/ledger.js";
import type { PoolState } from "../src/chain/types.js";

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !≈ ${b}`);
const FEE = 0.00035;

test("broker: open, add, reduce, flip and close with realised P&L and fees", () => {
  let s = emptyBroker(0);
  s = applyFill(s, -1, 100, FEE).state; // short 1 @100
  near(s.positionSol, -1); near(s.entryPrice, 100); near(s.feesUsd, -0.035);
  s = applyFill(s, -1, 110, FEE).state; // add: short 2 @105
  near(s.entryPrice, 105);
  const r = applyFill(s, 0.5, 95, FEE); // cover 0.5 @95 → +5
  near(r.fill.realizedUsd, 5); near(r.state.positionSol, -1.5); near(r.state.entryPrice, 105);
  s = applyFill(r.state, 2.5, 100, FEE).state; // cover 1.5 @100 (+7.5) and go long 1 @100
  near(s.realizedPnlUsd, 12.5); near(s.positionSol, 1); near(s.entryPrice, 100);
  near(unrealizedUsd(s, 102), 2);
  s = applyFill(s, -1, 102, FEE).state;
  near(s.positionSol, 0); near(s.entryPrice, 0); near(s.realizedPnlUsd, 14.5);
});

test("broker funding: positive rate pays shorts, charges longs, pro-rata by time", () => {
  const short = { ...emptyBroker(0), positionSol: -2, entryPrice: 100 };
  const a = accrueFunding(short, 3_600_000, 100, 0.0001, 3600); // one interval, 1 bp
  near(a.fundingUsd, 0.02);
  const long = { ...emptyBroker(0), positionSol: 2, entryPrice: 100 };
  near(accrueFunding(long, 1_800_000, 100, 0.0001, 3600).fundingUsd, -0.01);
});

// ---- keeper ----
const SOL = 1_000_000_000n, USD = 1_000_000n;
function pool(wsolSol: number): PoolState {
  return {
    pubkey: "pool", paused: false, maxPremiumBpsOfNotional: 150, maxOpenNotional: 40n * USD, maxUtilizationBps: 5000, spendWindowSecs: 86400,
    spendWindowStart: 0, spendWindowCap: 2n * USD, spendWindowSpent: 0n, lendShares: 0n, reservedUsdc: 0n, reservedWsol: 0n, openNotional: 0n,
    usdcVault: 40n * USD, wsolVault: BigInt(Math.round(wsolSol * 1e9)),
  };
}
function rig(opts: { wsol?: number; mark?: number; kill?: boolean; markAgeMs?: number; snapLagSecs?: number; band?: number } = {}) {
  let now = 1_796_000_000_000;
  const state = { wsol: opts.wsol ?? 0.3476, mark: opts.mark ?? 72, kill: opts.kill ?? false, markAgeMs: opts.markAgeMs ?? 1000, snapLagSecs: opts.snapLagSecs ?? 5, snapNull: false };
  const store = new MemoryLedgerStore();
  const k = new HedgeKeeper({
    snapshot: async () => (state.snapNull ? null : { now: Math.floor(now / 1000) - state.snapLagSecs, rounds: [], epochs: [], pool: pool(state.wsol) }),
    phoenix: {
      markPrice: async () => ({ symbol: "SOL", mark: state.mark, oracle: state.mark, fundingRatePerInterval: 0.00001, fundingRateAnnual: 0.0876, timestampMs: now - state.markAgeMs }),
      market: async () => ({ symbol: "SOL", status: "active", marketPubkey: "m", baseLotUnits: 0.01, takerFee: FEE, makerFee: 0.00005, fundingIntervalSeconds: 3600 }),
    },
    ivAt: () => () => 0.6,
    store,
    killSwitch: () => state.kill,
    config: { bandSol: opts.band ?? 0.05 },
    now: () => now,
  });
  return { k, state, store, advance: (ms: number) => { now += ms; } };
}

test("keeper hedges the pool delta in whole lots and then sits inside the band", async () => {
  const { k, state, advance } = rig();
  await k.tick();
  const s = k.status();
  assert.equal(s.halted, false);
  near(s.position.sizeSol, -0.35); // 0.3476 → 35 lots of 0.01
  assert.equal(k.ledger.fills.length, 1);
  assert.equal(k.ledger.fills[0].side, "sell");
  assert.equal(k.ledger.fills[0].simulated, true);
  state.wsol = 0.38; advance(5000); // +0.0324: inside the 0.05 band
  await k.tick();
  assert.equal(k.ledger.fills.length, 1);
  state.wsol = 0.45; advance(5000); // +0.1024 → rebalance to −0.45
  await k.tick();
  assert.equal(k.ledger.fills.length, 2);
  near(k.status().position.sizeSol, -0.45);
  assert.equal(k.status().mode, "simulated");
});

test("keeper caps the hedge at $100 notional and labels the fill", async () => {
  const { k } = rig({ wsol: 5, mark: 72 });
  await k.tick();
  const pos = k.status().position.sizeSol;
  assert.ok(Math.abs(pos) * 72 <= 100 + 0.72, `notional ${Math.abs(pos) * 72}`);
  assert.equal(k.ledger.fills[0].reason, "cap");
});

test("keeper halts (no trade) on stale Phoenix price, stale or missing devnet snapshot", async () => {
  for (const o of [{ markAgeMs: 120_000 }, { snapLagSecs: 600 }]) {
    const { k } = rig(o);
    await k.tick();
    assert.equal(k.status().halted, true);
    assert.equal(k.ledger.fills.length, 0);
  }
  const { k, state } = rig();
  state.snapNull = true;
  await k.tick();
  assert.match(k.status().haltReason ?? "", /snapshot unavailable/);
});

test("kill switch flattens the position and stops hedging", async () => {
  const { k, state, advance } = rig();
  await k.tick();
  assert.ok(k.status().position.sizeSol < 0);
  state.kill = true; advance(5000);
  await k.tick();
  assert.equal(k.status().position.sizeSol, 0);
  assert.equal(k.ledger.fills.at(-1)!.reason, "kill_switch");
  advance(5000);
  await k.tick();
  assert.equal(k.ledger.fills.length, 2);
});

test("P&L: a hedged pool's price P&L is offset by the hedge (minus fees)", async () => {
  const { k, state, advance } = rig({ wsol: 1, mark: 100 });
  await k.tick(); // short 1 @100
  state.mark = 90; advance(60_000);
  await k.tick();
  const p = k.status().pnl;
  near(p.unhedgedPnlUsd, -10, 1e-6);
  near(p.hedgePricePnlUsd, 10, 1e-6);
  assert.ok(p.feesUsd < 0);
  near(p.hedgedPnlUsd, p.unhedgedPnlUsd + p.hedgePricePnlUsd + p.fundingUsd + p.feesUsd, 1e-9);
  assert.ok(Math.abs(p.hedgedPnlUsd) < 0.1);
});

test("ledger persists across keeper restarts", async () => {
  const { k, store } = rig();
  await k.tick();
  const k2 = new HedgeKeeper({ snapshot: async () => null, phoenix: { markPrice: async () => { throw new Error("x"); }, market: async () => { throw new Error("x"); } }, ivAt: () => () => 0.6, store, killSwitch: () => false });
  near(k2.status().position.sizeSol, -0.35);
  assert.equal(k2.ledger.fills.length, 1);
});
