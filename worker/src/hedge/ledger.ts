// Hedge ledger: broker state, fills and a thinned history, persisted to a JSON file (and mirrored to Supabase when it
// is reachable — see supabase/migrations/*_aspire_hedge.sql). Survives worker restarts so P&L is cumulative.
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { emptyBroker, type BrokerState } from "./sim-broker.js";

export interface FillRow {
  id: string;
  ts: number;
  side: "buy" | "sell";
  sizeSol: number;
  price: number;
  feeUsd: number;
  positionAfterSol: number;
  targetSol: number;
  poolDeltaSol: number;
  reason: "rebalance" | "kill_switch" | "cap";
  simulated: true;
}

export interface HistoryPoint {
  ts: number;
  spot: number;
  poolDeltaSol: number;
  hedgeSol: number;
  netDeltaSol: number;
  unhedgedPnlUsd: number;
  hedgedPnlUsd: number;
}

export interface LedgerState {
  version: 1;
  startedAt: number;
  broker: BrokerState;
  /** Σ pool delta × Δspot since start (pool price P&L, delta approximation). */
  poolPricePnlUsd: number;
  lastSpot: number | null;
  lastPoolDeltaSol: number | null;
  fills: FillRow[];
  history: HistoryPoint[];
}

export const MAX_FILLS = 2000;
export const MAX_HISTORY = 5000;

export const emptyLedger = (now: number): LedgerState => ({
  version: 1, startedAt: now, broker: emptyBroker(now), poolPricePnlUsd: 0, lastSpot: null, lastPoolDeltaSol: null, fills: [], history: [],
});

export interface LedgerStore {
  load(): LedgerState | null;
  save(s: LedgerState): void;
}

export class FileLedgerStore implements LedgerStore {
  constructor(private file: string) {}
  load(): LedgerState | null {
    if (!existsSync(this.file)) return null;
    try {
      const s = JSON.parse(readFileSync(this.file, "utf8")) as LedgerState;
      return s.version === 1 ? s : null;
    } catch {
      return null;
    }
  }
  save(s: LedgerState) {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(s));
    renameSync(tmp, this.file); // atomic replace
  }
}

export class MemoryLedgerStore implements LedgerStore {
  s: LedgerState | null = null;
  load() { return this.s ? structuredClone(this.s) : null; }
  save(s: LedgerState) { this.s = structuredClone(s); }
}
