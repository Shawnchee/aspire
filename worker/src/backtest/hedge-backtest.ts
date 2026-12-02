// Backtest: replay hourly SOL prices with a Aspire-style round schedule, pool long the options, hedged vs unhedged.
// Pure function over candles; the CLI (run.ts) feeds it Phoenix's real SOL history.
//
// Model (stated in the output, not hidden):
// - Every day at 08:00 UTC the pool buys a 1-day put and a 1-day call, each `size` SOL, strikes ±otm from spot.
// - Premium = Black price at an IV proxy = trailing 7-day realised vol × ivMult (no historical implied vol available).
// - Options book only (the escrowed WSOL of a put is a linear SOL position; hedging it is trivial and is left out).
// - Hedge: every hour, target = −hedgeRatio × Σ size × Black delta; trade in `lot` steps when |target − position| ≥ band;
//   taker fee on every trade; funding paid/received hourly at `fundingRate(t)` (fraction per hour, + = longs pay).
import { blackPrice } from "../pricer/bs.js";
import { blackDelta } from "../risk/greeks.js";

export interface Candle { time: number; close: number } // time ms (start of hour)

export interface BacktestParams {
  size: number;
  otm: number; // 0.02 = 2 % OTM
  ivMult: number;
  ivFloor: number;
  band: number;
  /** Fraction of the options delta that is hedged: target = −hedgeRatio × Σ size × delta. 1 = fully, 0 = unhedged. */
  hedgeRatio: number;
  lot: number;
  takerFee: number;
  fundingRate: (tMs: number) => number;
}

export const DEFAULT_BACKTEST: BacktestParams = { size: 1, otm: 0.02, ivMult: 1.1, ivFloor: 0.3, band: 0.05, hedgeRatio: 1, lot: 0.01, takerFee: 0.00035, fundingRate: () => 0 };

export interface DayRow {
  day: string;
  spotOpen: number;
  spotClose: number;
  iv: number;
  realisedVol: number;
  premiumUsd: number;
  payoffUsd: number;
  unhedgedUsd: number;
  hedgePriceUsd: number;
  fundingUsd: number;
  feesUsd: number;
  hedgedUsd: number;
}

export interface BacktestResult {
  params: Omit<BacktestParams, "fundingRate">;
  from: string;
  to: string;
  days: DayRow[];
  totals: Omit<DayRow, "day" | "spotOpen" | "spotClose" | "iv" | "realisedVol"> & { avgIv: number; avgRealisedVol: number; trades: number };
}

const HOUR = 3_600_000;
const YEAR_H = 365 * 24;

function realisedVol(closes: number[]): number {
  if (closes.length < 3) return NaN;
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]));
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1);
  return Math.sqrt(v * YEAR_H);
}

export function runBacktest(candles: Candle[], p: BacktestParams = DEFAULT_BACKTEST): BacktestResult {
  const cs = [...candles].sort((a, b) => a.time - b.time);
  const days: DayRow[] = [];
  let trades = 0;
  let hedge = 0;
  // start once we have 7 days of history for the IV proxy
  const startIdx = cs.findIndex((c) => c.time >= cs[0].time + 7 * 24 * HOUR && new Date(c.time).getUTCHours() === 8);
  if (startIdx < 0) throw new Error("need > 7 days of hourly candles");

  for (let i = startIdx; i + 24 < cs.length; i += 24) {
    const open = cs[i];
    if (new Date(open.time).getUTCHours() !== 8) { // re-align on gaps
      const j = cs.findIndex((c, k) => k > i && new Date(c.time).getUTCHours() === 8);
      if (j < 0) break;
      i = j - 24;
      continue;
    }
    const hist = cs.slice(Math.max(0, i - 7 * 24), i + 1).map((c) => c.close);
    const rvTrail = realisedVol(hist);
    const iv = Math.max(p.ivFloor, (Number.isFinite(rvTrail) ? rvTrail : p.ivFloor) * p.ivMult);
    const S0 = open.close;
    const Kp = S0 * (1 - p.otm), Kc = S0 * (1 + p.otm);
    const T0 = 1 / 365;
    const premium = p.size * (blackPrice("put", S0, Kp, T0, iv) + blackPrice("call", S0, Kc, T0, iv));
    let hedgePx = 0, funding = 0, fees = 0;
    const dayCloses = [S0];
    for (let h = 0; h < 24; h++) {
      const c = cs[i + h];
      const S = c.close;
      const tau = (24 - h) / YEAR_H;
      const optDelta = p.size * (blackDelta("put", S, Kp, tau, iv) + blackDelta("call", S, Kc, tau, iv));
      const target = -p.hedgeRatio * optDelta;
      const diff = target - hedge;
      const lots = Math.round(diff / p.lot);
      if (lots !== 0 && Math.abs(diff) >= p.band) {
        const q = lots * p.lot;
        fees -= Math.abs(q) * S * p.takerFee;
        hedge += q;
        trades++;
      }
      const next = cs[i + h + 1];
      hedgePx += hedge * (next.close - S);
      funding += -hedge * S * p.fundingRate(c.time);
      dayCloses.push(next.close);
    }
    const ST = cs[i + 24].close;
    const payoff = p.size * (Math.max(0, Kp - ST) + Math.max(0, ST - Kc));
    // options expire: the hedge for them is no longer needed; close it at expiry
    if (hedge !== 0) { fees -= Math.abs(hedge) * ST * p.takerFee; hedge = 0; trades++; }
    const unhedged = payoff - premium;
    days.push({
      day: new Date(open.time).toISOString().slice(0, 10), spotOpen: S0, spotClose: ST, iv, realisedVol: realisedVol(dayCloses),
      premiumUsd: premium, payoffUsd: payoff, unhedgedUsd: unhedged, hedgePriceUsd: hedgePx, fundingUsd: funding, feesUsd: fees,
      hedgedUsd: unhedged + hedgePx + funding + fees,
    });
  }
  const sum = (k: keyof DayRow) => days.reduce((a, d) => a + (d[k] as number), 0);
  const { fundingRate: _f, ...params } = p;
  return {
    params, from: days[0]?.day ?? "", to: days.at(-1)?.day ?? "", days,
    totals: {
      premiumUsd: sum("premiumUsd"), payoffUsd: sum("payoffUsd"), unhedgedUsd: sum("unhedgedUsd"), hedgePriceUsd: sum("hedgePriceUsd"),
      fundingUsd: sum("fundingUsd"), feesUsd: sum("feesUsd"), hedgedUsd: sum("hedgedUsd"),
      avgIv: days.length ? sum("iv") / days.length : 0, avgRealisedVol: days.length ? sum("realisedVol") / days.length : 0, trades,
    },
  };
}
