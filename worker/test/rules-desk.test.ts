import { test } from "node:test";
import assert from "node:assert/strict";
import { createRulesDesk, rulesHorizonSecs, RULES_DESK_ID } from "../src/desk/rules.js";
import type { DeskTools, PlanView, PriceGrid } from "../src/desk/types.js";

// Quick epochs auction in [E−600, E−540]; 15:00 UTC (1796223600) is the target here.
const NOW_S = 1796223600 - 570; // 14:50:30 UTC on 2 Dec 2026, inside the 15:00 quick epoch auction window
const QUICK_E = Math.ceil((NOW_S + 1) / 600) * 600;

function plan(over: Partial<PlanView> = {}): PlanView {
  return {
    plan_id: "P", owner: "O", asset: "SOL", asset_mint: "M", asset_decimals: 9, side: "buy", phase: "accumulate", quick: true,
    target_strike: "72000000", exit_strike: "0", lock_strike: true, strike_min: "72000000", strike_max: "72000000", call_strike_min: "0", call_strike_max: "0",
    strike_tick: "10000", size_total: "100000000", size_filled: "0", collateral_principal: "7200000", min_premium_bps_per_day: 0,
    max_expiry_secs: 86_400 * 30, horizon_end: NOW_S + 86_400 * 30, max_rounds_per_day: 24, rounds_today: 0, paused: false, status: "active",
    active_round: null, pending_settlement: null, fee_bps: 0,
    open_epochs: [{ expiry: QUICK_E, kind: "quick" }, { expiry: NOW_S + 86_400 * 2, kind: "std" }, { expiry: NOW_S + 86_400 * 7, kind: "std" }, { expiry: NOW_S + 86_400 * 21, kind: "std" }],
    ...over,
  };
}

function tools(p: PlanView, cellOver: Record<string, unknown> = {}, calls: unknown[] = []): DeskTools {
  return {
    get_plan: async () => p,
    get_spot: async () => ({ asset: "SOL", price: "72000000", conf: "0", publish_time: NOW_S, source: "test" }),
    price_grid: async (a) => {
      calls.push(a);
      return { asset: "SOL", kind: a.kind, size: a.size, spot: "72000000", cells: [{ strike: a.strikes[0], expiry: a.expiries[0], fair_premium: "60000", bid_premium: "50000", premium_start: "75000", premium_floor: "50000", fair_iv: 0.6, ...cellOver }] } as PriceGrid;
    },
    fill_probability: async () => { throw new Error("unused"); },
    lend_apy: async () => { throw new Error("unused"); },
    venue_dispersion: async () => { throw new Error("unused"); },
    spot_moves: async () => { throw new Error("unused"); },
  };
}

const run = (p: PlanView, cell?: Record<string, unknown>, calls?: unknown[]) => createRulesDesk(tools(p, cell, calls), () => NOW_S * 1000).runDesk({ plan_id: "P", kind: "round" });

test("quick buy plan opens a put at the plan price, full size, premiums copied from the grid", async () => {
  const calls: any[] = [];
  const r = await run(plan(), {}, calls);
  assert.equal(r.final.status, "open");
  const p = r.final.proposal!;
  assert.deepEqual([p.strike, p.size, p.expiry, p.auction_secs, p.premium_start, p.premium_floor], ["72000000", "100000000", QUICK_E, 30, "75000", "50000"]);
  assert.equal(calls[0].kind, "put");
  assert.equal(r.memo.model_ids.quant, RULES_DESK_ID);
  assert.equal(r.memo_hash.length, 32);
});

test("std plan picks the epoch closest to the distance horizon", async () => {
  assert.equal(rulesHorizonSecs(0.01), 1.5 * 86_400);
  assert.equal(rulesHorizonSecs(0.05), 7 * 86_400);
  assert.equal(rulesHorizonSecs(0.2), 21 * 86_400);
  const near = await run(plan({ quick: false, target_strike: "71500000" }));
  assert.equal(near.final.proposal!.expiry, NOW_S + 86_400 * 2);
  assert.equal(near.final.proposal!.auction_secs, 300);
  const far = await run(plan({ quick: false, target_strike: "60000000" }));
  assert.equal(far.final.proposal!.expiry, NOW_S + 86_400 * 21);
});

test("sell plan opens a call; skips paused, filled, unsettled and unpriceable plans", async () => {
  const calls: any[] = [];
  await run(plan({ side: "sell" }), {}, calls);
  assert.equal(calls[0].kind, "call");
  assert.equal((await run(plan({ paused: true }))).final.status, "skip");
  assert.equal((await run(plan({ size_filled: "100000000" }))).final.status, "stop");
  assert.equal((await run(plan({ side: "wheel", size_filled: "100000000" }))).final.status, "flip");
  assert.equal((await run(plan({ pending_settlement: "R" }))).final.status, "skip");
  assert.equal((await run(plan(), { error: "fewer than 2 venues" })).final.status, "skip");
  const zero = await run(plan(), { premium_start: "0", premium_floor: "0" });
  assert.equal(zero.final.status, "skip");
  assert.match(zero.final.reason, /premium rounds to zero/);
});

test("a chain rejection is not retried with new numbers", async () => {
  const desk = createRulesDesk(tools(plan()), () => NOW_S * 1000);
  const first = await desk.runDesk({ plan_id: "P", kind: "round" });
  const retry = await desk.retryWithChainError(first, "StalePrice");
  assert.equal(retry.final.status, "skip");
  assert.match(retry.final.reason, /StalePrice/);
});
