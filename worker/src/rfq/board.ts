// Standing quote board: "sell to the pool" quotes for single puts and calls around spot, for one expiry.
// Cells are priced through quoteRfq (same path as POST /v1/rfq). A cell the pool would take gets a quote SIGNED by Aspire's quote key,
// at a fixed premium, valid for a stated time. The signed quotes live in their own bounded store (signer.ts), never in the RFQ book.
// The worker honours a signed quote off-chain; the on-chain program does not check the signature.
import type { OptKind, RfqQuote, RfqRequest } from "./rfq.js";
import type { SignedQuoteBody } from "./signer.js";

export const BOARD_DEFAULT_SIZE = 0.1;
export const BOARD_CACHE_MS = 30_000;
export const BOARD_STRIKES_PER_SIDE = 5;
/** Only these sizes get signed quotes; any other size returns indicative prices with no signature. */
export const BOARD_SIGNED_SIZES = [0.1, 0.25, 0.5, 1];

export interface BoardCell {
  type: OptKind;
  strike: number;
  /** USD the requester receives for selling this option to the pool; null when the pricer could not price it. */
  premiumUsd: number | null;
  /** true only when the pool would take it now (the accept route returns the devnet plan). */
  accepted: boolean;
  /** Why the pool refuses, or why the cell could not be priced. Empty when accepted. */
  reasons: string[];
  /** Requester's delta in SOL for this size (negative for a sold call, positive for a sold put). null when unpriced. */
  deltaSol: number | null;
  /** Firm quote signed by Aspire at exactly `premiumUsd`; present only for cells the pool would take (and while the signed store has room). */
  quote?: SignedQuoteBody;
  /** Ed25519 signature (base58) over the canonical quote message. */
  signature?: string;
}

export interface Board {
  expiry: number;
  spot: number;
  size: number;
  generatedAt: number;
  /** Signer public key (base58); verify each cell's signature against it. */
  signer: string;
  /** ms epoch; after this a fresh set of quotes is signed. Quotes already issued stay takeable until their own validUntil. */
  refreshAt: number;
  /** Set when something stopped quotes from being signed (for example the signed store is full). */
  notice?: string;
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

export type CellQuoter = (req: RfqRequest) => RfqQuote | { error: string };

export const BOARD_MIN_SIZE = 0.01;
export const BOARD_MAX_SIZE = 10;
export const BOARD_MAX_CACHED = 24;

/** Round to 0.01 SOL lots; null when outside [0.01, 10] or not a number. */
export function normalizeBoardSize(x: number): number | null {
  if (!Number.isFinite(x)) return null;
  const r = Math.round(x * 100) / 100;
  return r >= BOARD_MIN_SIZE && r <= BOARD_MAX_SIZE ? r : null;
}

/** Listed expiries: next three daily 08:00 UTC plus the next two Fridays (mirrors the app's expiryChoices). */
export function listedExpiries(nowMs: number): number[] {
  const out = new Set<number>();
  const d0 = new Date(nowMs);
  let t = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate(), 8) / 1000;
  if (t * 1000 <= nowMs + 3600_000) t += 86_400;
  for (let i = 0; i < 3; i++) out.add(t + i * 86_400);
  let f = t;
  while (new Date(f * 1000).getUTCDay() !== 5) f += 86_400;
  out.add(f);
  out.add(f + 7 * 86_400);
  return [...out].sort((a, b) => a - b);
}

export type CellSigner = (c: { type: OptKind; strike: number; expiry: number; size: number; premiumUsd: number }) => { quote: SignedQuoteBody; signature: string } | { error: string };

/** Build a board. Without `sign` (pricing only, e.g. best-expiry scans) no quotes are signed or stored. */
export function buildBoard(p: { expiry: number; size: number; spot: number; nowMs: number; signer?: string; unsignedReason?: string }, quote: CellQuoter, sign?: CellSigner): Board {
  let notice: string | undefined;
  const { puts, calls } = boardStrikes(p.spot);
  const cell = (type: OptKind, strike: number): BoardCell => {
    let r: RfqQuote | { error: string };
    try { r = quote({ structure: "vanilla", type, strikes: [strike], expiry: p.expiry, size: p.size, direction: "sell" }); }
    catch (e) { r = { error: `quote failed: ${(e as Error).message}` }; }
    if ("error" in r) return { type, strike, premiumUsd: null, accepted: false, reasons: [r.error], deltaSol: null };
    const q: RfqQuote = r;
    // Never promise more than the pool itself would pay: sign the lower of the RFQ price and the pool's own premium.
    const poolPremium = q.execution.pool?.premiumUsd;
    const raw = poolPremium != null ? Math.min(-q.netPremiumUsd, poolPremium) : -q.netPremiumUsd;
    const premiumUsd = Math.round(raw * 1e4) / 1e4;
    const out: BoardCell = {
      type, strike, premiumUsd,
      accepted: q.execution.onchain, reasons: q.execution.onchain ? [] : q.execution.pool?.reasons.length ? q.execution.pool.reasons : [q.execution.reason],
      deltaSol: Math.round(q.requesterDeltaSol * 1e6) / 1e6,
    };
    if (out.accepted && !sign && p.unsignedReason) { notice = p.unsignedReason; out.reasons = [p.unsignedReason]; return out; }
    if (out.accepted && sign) {
      if (!(premiumUsd > 0)) { out.accepted = false; out.reasons = ["premium rounds to zero"]; return out; }
      const s = sign({ type, strike, expiry: p.expiry, size: p.size, premiumUsd });
      if ("error" in s) { notice = s.error; out.reasons = [`not signed: ${s.error}`]; }
      else { out.quote = s.quote; out.signature = s.signature; }
    }
    return out;
  };
  const pc = puts.map((k) => cell("put", k)), cc = calls.map((k) => cell("call", k));
  return { expiry: p.expiry, spot: p.spot, size: p.size, generatedAt: p.nowMs, signer: p.signer ?? "", refreshAt: p.nowMs + BOARD_CACHE_MS, ...(notice ? { notice } : {}), puts: pc, calls: cc };
}

/** Listed expiry with the most cells the pool would take right now (ties: the default-Friday rule, then the earliest). Falls back to the default rule when nothing prices. */
export function pickBestExpiry(nowMs: number, counts: { expiry: number; accepted: number; total: number }[]): { expiry: number; accepted: number; total: number; fallback: boolean } {
  const def = defaultBoardExpiry(nowMs);
  const best = [...counts].sort((a, b) => b.accepted - a.accepted || (a.expiry === def ? -1 : b.expiry === def ? 1 : 0) || a.expiry - b.expiry)[0];
  if (!best || best.accepted === 0) return { expiry: def, accepted: counts.find((c) => c.expiry === def)?.accepted ?? 0, total: counts.find((c) => c.expiry === def)?.total ?? 0, fallback: true };
  return { ...best, fallback: false };
}

/** Per-(expiry,size) cache, bounded to BOARD_MAX_CACHED entries. Concurrent callers share one build; a board past `refreshAt` is never served. */
export class BoardCache {
  private m = new Map<string, { board: Board; at: number }>();
  private inflight = new Map<string, Promise<Board>>();
  constructor(private now: () => number = Date.now, private ttlMs = BOARD_CACHE_MS) {}

  async get(expiry: number, size: number, build: () => Promise<Board>): Promise<Board> {
    const key = `${expiry}|${size}`;
    const hit = this.m.get(key);
    const t = this.now();
    if (hit && t - hit.at < this.ttlMs && t < hit.board.refreshAt) return hit.board;
    const running = this.inflight.get(key);
    if (running) return running;
    const p = build().then((board) => {
      this.m.set(key, { board, at: this.now() });
      if (this.m.size > BOARD_MAX_CACHED) this.m.delete(this.m.keys().next().value!);
      return board;
    }).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
}
