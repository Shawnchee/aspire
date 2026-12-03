// Standing quote board: pre-priced "sell to the pool" quotes for single puts and calls around spot, for one expiry.
// Every cell is a real RFQ vanilla SELL quote made through quoteRfq and saved in the RFQ book, so POST /v1/rfq/:id/accept works on it.
// "Standing" means the worker holds a firm quote (30 s) for each cell; nothing here is signed or enforced on-chain.
import type { OptKind, RfqQuote, RfqRequest } from "./rfq.js";
import type { StoredQuote } from "./store.js";

export const BOARD_DEFAULT_SIZE = 0.1;
export const BOARD_CACHE_MS = 10_000;
export const BOARD_STRIKES_PER_SIDE = 5;

export interface BoardCell {
  type: OptKind;
  strike: number;
  /** USD the requester receives for selling this option to the pool; null when the pricer could not price it. */
  premiumUsd: number | null;
  /** RFQ id; POST /v1/rfq/:id/accept. null when the cell could not be priced. */
  id: string | null;
  /** true only when the pool would take it now (the accept route returns the devnet plan). */
  accepted: boolean;
  /** Why the pool refuses, or why the cell could not be priced. Empty when accepted. */
  reasons: string[];
  /** Requester's delta in SOL for this size (negative for a sold call, positive for a sold put). null when unpriced. */
  deltaSol: number | null;
}

export interface Board {
  expiry: number;
  spot: number;
  size: number;
  generatedAt: number;
  /** ms epoch; the earliest time any cell's quote stops being firm. */
  firmUntil: number;
  puts: BoardCell[];
  calls: BoardCell[];
}

/** Strike step in USD: $1 below $40, $2 above. */
export const strikeStep = (spot: number) => (spot < 40 ? 1 : 2);

/** Strikes strictly below spot (puts) and strictly above spot (calls), nearest first, on the step grid. */
export function boardStrikes(spot: number, perSide = BOARD_STRIKES_PER_SIDE): { puts: number[]; calls: number[] } {
  const step = strikeStep(spot);
  const below = Math.ceil(spot / step - 1e-9) * step - step; // largest grid point < spot
  const above = Math.floor(spot / step + 1e-9) * step + step; // smallest grid point > spot
  const puts: number[] = [], calls: number[] = [];
  for (let i = 0; i < perSide; i++) {
    if (below - i * step > 0) puts.push(below - i * step);
    calls.push(above + i * step);
  }
  return { puts, calls };
}

/** First Friday 08:00 UTC at least 2.5 days after nowMs (same default as the RFQ page). */
export function defaultBoardExpiry(nowMs: number): number {
  const d = new Date(nowMs);
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8) / 1000;
  const min = nowMs / 1000 + 2.5 * 86_400;
  while (new Date(t * 1000).getUTCDay() !== 5 || t < min) t += 86_400;
  return t;
}

export type CellQuoter = (req: RfqRequest) => StoredQuote | { error: string };

export function buildBoard(p: { expiry: number; size: number; spot: number; nowMs: number }, quote: CellQuoter): Board {
  const { puts, calls } = boardStrikes(p.spot);
  let firmUntil = Infinity;
  const cell = (type: OptKind, strike: number): BoardCell => {
    let r: StoredQuote | { error: string };
    try { r = quote({ structure: "vanilla", type, strikes: [strike], expiry: p.expiry, size: p.size, direction: "sell" }); }
    catch (e) { r = { error: `quote failed: ${(e as Error).message}` }; }
    if ("error" in r) return { type, strike, premiumUsd: null, id: null, accepted: false, reasons: [r.error], deltaSol: null };
    firmUntil = Math.min(firmUntil, r.expiresAt);
    const q: RfqQuote = r;
    return {
      type, strike, id: r.id, premiumUsd: Math.round(-q.netPremiumUsd * 1e4) / 1e4,
      accepted: q.execution.onchain, reasons: q.execution.onchain ? [] : q.execution.pool?.reasons.length ? q.execution.pool.reasons : [q.execution.reason],
      deltaSol: Math.round(q.requesterDeltaSol * 1e6) / 1e6,
    };
  };
  const pc = puts.map((k) => cell("put", k)), cc = calls.map((k) => cell("call", k));
  return { expiry: p.expiry, spot: p.spot, size: p.size, generatedAt: p.nowMs, firmUntil: Number.isFinite(firmUntil) ? firmUntil : p.nowMs, puts: pc, calls: cc };
}

/** Per-(expiry,size) cache. Concurrent callers share one build; a board is never served past its own firmUntil. */
export class BoardCache {
  private m = new Map<string, { board: Board; at: number }>();
  private inflight = new Map<string, Promise<Board>>();
  constructor(private now: () => number = Date.now, private ttlMs = BOARD_CACHE_MS) {}

  async get(expiry: number, size: number, build: () => Promise<Board>): Promise<Board> {
    const key = `${expiry}|${size}`;
    const hit = this.m.get(key);
    const t = this.now();
    if (hit && t - hit.at < this.ttlMs && t < hit.board.firmUntil) return hit.board;
    const running = this.inflight.get(key);
    if (running) return running;
    const p = build().then((board) => {
      this.m.set(key, { board, at: this.now() });
      if (this.m.size > 50) this.m.delete(this.m.keys().next().value!);
      return board;
    }).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
}
