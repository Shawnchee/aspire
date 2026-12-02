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

const wavy = () => series((i) => 100 * Math.exp(0.02 * Math.sin(i / 3) + 0.01 * Math.sin(i / 17) + 0.0004 * i), 24 * 30);

test("defaults are unchanged: explicit hedgeRatio 1 gives identical results to DEFAULT_BACKTEST", () => {
  assert.equal(DEFAULT_BACKTEST.hedgeRatio, 1);
  const a = runBacktest(wavy());
  const b = runBacktest(wavy(), { ...DEFAULT_BACKTEST, hedgeRatio: 1 });
  assert.deepEqual(a.totals, b.totals);
  assert.ok(a.totals.trades > 0 && a.totals.feesUsd < 0);
});

test("hedgeRatio 0 is the unhedged book: no trades, no hedge P&L, fees or funding", () => {
  const r = runBacktest(wavy(), { ...DEFAULT_BACKTEST, hedgeRatio: 0, fundingRate: () => 0.0001 });
  assert.equal(r.totals.trades, 0);
  assert.equal(r.totals.hedgePriceUsd, 0);
  assert.equal(r.totals.feesUsd, 0);
  assert.equal(r.totals.fundingUsd, 0);
  assert.ok(Math.abs(r.totals.hedgedUsd - r.totals.unhedgedUsd) < 1e-12);
});

test("hedgeRatio 0.5 trades roughly half the notional of a full hedge", () => {
  // small band so the position tracks the target closely
  const full = runBacktest(wavy(), { ...DEFAULT_BACKTEST, band: 0.01, hedgeRatio: 1 });
  const half = runBacktest(wavy(), { ...DEFAULT_BACKTEST, band: 0.01, hedgeRatio: 0.5 });
  const ratio = Math.abs(half.totals.feesUsd) / Math.abs(full.totals.feesUsd); // fees ∝ traded notional
  assert.ok(ratio > 0.35 && ratio < 0.65, `fee ratio ${ratio}`);
  assert.equal(half.totals.unhedgedUsd, full.totals.unhedgedUsd);
});
