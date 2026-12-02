// Backtest sanity: flat prices → options expire worthless, no hedge P&L; hedged = unhedged + components.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runBacktest, DEFAULT_BACKTEST } from "../src/backtest/hedge-backtest.js";

const H = 3_600_000;
const start = Date.UTC(2026, 9, 1, 0);
const series = (f: (i: number) => number, n = 24 * 20) => Array.from({ length: n }, (_, i) => ({ time: start + i * H, close: f(i) }));

test("flat price: premium lost, payoff 0, no hedge P&L", () => {
  const r = runBacktest(series(() => 100));
  assert.ok(r.days.length >= 10);
  assert.equal(r.totals.payoffUsd, 0);
  assert.equal(r.totals.hedgePriceUsd, 0);
  assert.ok(r.totals.premiumUsd > 0);
  assert.ok(Math.abs(r.totals.unhedgedUsd + r.totals.premiumUsd) < 1e-9);
});

test("totals add up and days start at 08:00 UTC after 7 days of history", () => {
  const r = runBacktest(series((i) => 100 * Math.exp(0.01 * Math.sin(i / 3) + 0.0005 * i)));
  for (const d of r.days) assert.ok(Math.abs(d.hedgedUsd - (d.unhedgedUsd + d.hedgePriceUsd + d.fundingUsd + d.feesUsd)) < 1e-9);
  assert.ok(r.from >= "2026-10-08");
  assert.equal(r.params.size, DEFAULT_BACKTEST.size);
});
