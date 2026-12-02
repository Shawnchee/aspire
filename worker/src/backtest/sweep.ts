// CLI: parameter sweep over the hedge backtest. One fetch of Phoenix candles + funding, then the grid. Read-only.
// `pnpm --filter @aspire/worker exec tsx src/backtest/sweep.ts [--json ../docs/perps-hackathon/backtest-sweep.json]`
import { writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { runBacktest, DEFAULT_BACKTEST, type BacktestResult } from "./hedge-backtest.js";
import { fetchCandles, fetchFunding } from "./data.js";

const IV_MULTS = [0.9, 1.0, 1.1];
const BANDS = [0.05, 0.1, 0.2];
const RATIOS = [1, 0.5];
const HOUR = 3_600_000;

export interface SweepRow {
  ivMult: number; band: number | null; hedgeRatio: number; label: string;
  premiumUsd: number; payoffUsd: number;
  unhedgedUsd: number; hedgedUsd: number; hedgingNetUsd: number;
  hedgePriceUsd: number; fundingUsd: number; feesUsd: number; trades: number;
  dailyStdUnhedged: number; dailyStdHedged: number; varianceReductionPct: number;
  avgIv: number; avgRealisedVol: number;
}

const std = (xs: number[]) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); };

function row(res: BacktestResult, label: string, band: number | null): SweepRow {
  const t = res.totals;
  const sU = std(res.days.map((d) => d.unhedgedUsd)), sH = std(res.days.map((d) => d.hedgedUsd));
  return {
    ivMult: res.params.ivMult, band, hedgeRatio: res.params.hedgeRatio, label,
    premiumUsd: t.premiumUsd, payoffUsd: t.payoffUsd,
    unhedgedUsd: t.unhedgedUsd, hedgedUsd: t.hedgedUsd, hedgingNetUsd: t.hedgedUsd - t.unhedgedUsd,
    hedgePriceUsd: t.hedgePriceUsd, fundingUsd: t.fundingUsd, feesUsd: t.feesUsd, trades: t.trades,
    dailyStdUnhedged: sU, dailyStdHedged: sH, varianceReductionPct: sU > 0 ? (1 - (sH / sU) ** 2) * 100 : 0,
    avgIv: t.avgIv, avgRealisedVol: t.avgRealisedVol,
  };
}

const candles = await fetchCandles();
const fd = await fetchFunding(Math.min(...candles.map((k) => k.time)));
const fundingRate = (t: number) => fd.rates.get(Math.floor(t / HOUR) * HOUR) ?? 0;

const rows: SweepRow[] = [];
let window = { from: "", to: "", days: 0 };
for (const ivMult of IV_MULTS) {
  const base = runBacktest(candles, { ...DEFAULT_BACKTEST, ivMult, hedgeRatio: 0, fundingRate });
  window = { from: base.from, to: base.to, days: base.days.length };
  rows.push(row(base, "unhedged", null));
  for (const hedgeRatio of RATIOS) for (const band of BANDS) rows.push(row(runBacktest(candles, { ...DEFAULT_BACKTEST, ivMult, band, hedgeRatio, fundingRate }), "hedged", band));
}

// Funding coverage over the days the backtest actually uses (08:00 UTC of first day → 08:00 UTC after the last day).
const w0 = Date.parse(window.from + "T08:00:00Z"), w1 = Date.parse(window.to + "T08:00:00Z") + 24 * HOUR;
let covered = 0, total = 0;
for (let t = w0; t < w1; t += HOUR) { total++; if (fd.rates.has(t)) covered++; }

const sorted = [...candles].sort((a, b) => a.time - b.time);
const git = (c: string) => { try { return execSync(c, { encoding: "utf8" }).trim(); } catch { return "unknown"; } };
const out = {
  generatedAt: new Date().toISOString(),
  gitCommit: git("git rev-parse HEAD"), gitDirty: git("git status --porcelain -- src/backtest").length > 0,
  mode: "simulated", source: "Phoenix SOL 1h candles (mark close) + funding rate history (public GETs)",
  candles: { count: candles.length, first: new Date(sorted[0].time).toISOString(), last: new Date(sorted.at(-1)!.time).toISOString() },
  backtestWindow: window,
  funding: { points: fd.points, first: fd.firstIso, last: fd.lastIso, hoursInBacktestWindow: total, hoursCovered: covered, coveragePct: (covered / total) * 100, uncoveredTreatedAs: 0 },
  grid: { ivMult: IV_MULTS, band: BANDS, hedgeRatio: RATIOS },
  fixed: { size: DEFAULT_BACKTEST.size, otm: DEFAULT_BACKTEST.otm, ivFloor: DEFAULT_BACKTEST.ivFloor, lot: DEFAULT_BACKTEST.lot, takerFee: DEFAULT_BACKTEST.takerFee, ivProxy: "trailing 7d realised vol × ivMult" },
  rows,
};
console.log(`candles ${candles.length}; window ${window.from} → ${window.to} (${window.days} d); funding ${fd.points} pts ${fd.firstIso} → ${fd.lastIso}; covers ${covered}/${total} backtest hours`);
const usd = (x: number) => (x < 0 ? "−$" : "$") + Math.abs(x).toFixed(2);
for (const r of rows) console.log(`iv×${r.ivMult} ${r.label.padEnd(8)} band ${String(r.band ?? "-").padEnd(4)} ratio ${r.hedgeRatio} | unh ${usd(r.unhedgedUsd)} hed ${usd(r.hedgedUsd)} net ${usd(r.hedgingNetUsd)} | px ${usd(r.hedgePriceUsd)} fund ${usd(r.fundingUsd)} fee ${usd(r.feesUsd)} n=${r.trades} | var− ${r.varianceReductionPct.toFixed(1)}%`);
const i = process.argv.indexOf("--json");
if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify(out, null, 2) + "\n");
