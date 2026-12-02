// Read-only data fetch for the backtests: Phoenix SOL 1h candles and hourly funding history (public GETs only).
import { createPhoenixClient } from "@ellipsis-labs/rise";
import { PHOENIX_API_URL } from "../phoenix/client.js";
import type { Candle } from "./hedge-backtest.js";

const HOUR = 3_600_000;
const client = (): any => createPhoenixClient({ apiUrl: PHOENIX_API_URL, ws: false, exchangeMetadata: { stream: false } } as any);

export async function fetchCandles(limit = 2500): Promise<Candle[]> {
  const raw: any[] = await client().api.candles().getCandles("SOL", { timeframe: "1h", limit });
  return raw.map((k) => ({ time: Number(k.time) < 1e12 ? Number(k.time) * 1000 : Number(k.time), close: Number(k.markClose ?? k.close) })).filter((k) => k.close > 0);
}

export interface FundingData {
  /** hour start (ms) → funding rate as a fraction per hour (+ = longs pay shorts) */
  rates: Map<number, number>;
  points: number;
  firstIso: string;
  lastIso: string;
}

// `getFundingRateHistory` takes startTime/endTime in MILLISECONDS (seconds return nothing) and at most 5000 points per call;
// we page forward by startTime. Its `fundingRatePercentage` is percent per hour (÷100 = fraction).
// (`getFundingOverview*.fundingRate` is in basis points, not percent: do not mix them up.)
export async function fetchFunding(fromMs: number, toMs = Date.now()): Promise<FundingData> {
  const api = client().api.funding();
  const rates = new Map<number, number>();
  let start = fromMs;
  for (let page = 0; page < 20; page++) {
    const r = await api.getFundingRateHistory("SOL", { startTime: start, endTime: toMs, limit: 5000 });
    const pts: any[] = r.rates ?? [];
    for (const pt of pts) rates.set(Math.floor(Number(pt.timestamp) * 1000 / HOUR) * HOUR, Number(pt.fundingRatePercentage) / 100);
    if (pts.length < 5000) break;
    start = Number(pts.at(-1).timestamp) * 1000 + 1;
  }
  const ks = [...rates.keys()].sort((a, b) => a - b);
  return { rates, points: ks.length, firstIso: ks.length ? new Date(ks[0]).toISOString() : "", lastIso: ks.length ? new Date(ks.at(-1)!).toISOString() : "" };
}
