// CLI: backtest on Phoenix's real SOL hourly candles and hourly funding history. Read-only.
// `pnpm --filter @aspire/worker exec tsx src/backtest/run.ts [--json out.json]`
import { writeFileSync } from "node:fs";
import { runBacktest, DEFAULT_BACKTEST } from "./hedge-backtest.js";
import { fetchCandles, fetchFunding } from "./data.js";

const candles = await fetchCandles();
const fd = await fetchFunding(Math.min(...candles.map((k) => k.time)));
const funding = fd.rates;
const fundingCovered = fd.points;

const res = runBacktest(candles, { ...DEFAULT_BACKTEST, fundingRate: (t) => funding.get(Math.floor(t / 3600_000) * 3600_000) ?? 0 });
const t = res.totals;
const usd = (x: number) => (x < 0 ? "−$" : "$") + Math.abs(x).toFixed(2);
console.log(`SOL hourly candles from Phoenix: ${candles.length} (${res.from} → ${res.to}, ${res.days.length} days); funding points: ${fundingCovered} (${fd.firstIso} → ${fd.lastIso})`);
console.log(`Daily: pool buys a 1-day ${res.params.otm * 100}% OTM put + call, ${res.params.size} SOL each; IV proxy = 7d realised × ${res.params.ivMult}`);
console.log(`avg IV paid ${(t.avgIv * 100).toFixed(1)}% · avg realised (day) ${(t.avgRealisedVol * 100).toFixed(1)}% · hedge trades ${t.trades}`);
console.log(`premium paid ${usd(-t.premiumUsd)} · option payoff ${usd(t.payoffUsd)} · UNHEDGED ${usd(t.unhedgedUsd)}`);
console.log(`hedge price ${usd(t.hedgePriceUsd)} · funding ${usd(t.fundingUsd)} · fees ${usd(t.feesUsd)} · HEDGED ${usd(t.hedgedUsd)}`);
const dStd = (k: "unhedgedUsd" | "hedgedUsd") => { const xs = res.days.map((d) => d[k]); const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); };
console.log(`daily P&L std-dev: unhedged ${usd(dStd("unhedgedUsd"))} · hedged ${usd(dStd("hedgedUsd"))}`);
const i = process.argv.indexOf("--json");
if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify({ ...res, fundingPoints: fundingCovered, source: "Phoenix SOL 1h candles (mark close) + funding rate history", fundingWindow: { first: fd.firstIso, last: fd.lastIso } }, null, 2));
