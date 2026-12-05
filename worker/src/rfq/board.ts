// Standing quote board: "sell to the pool" liquidity for single puts and calls around spot, for one expiry.
// Cells are priced through quoteRfq (same path as POST /v1/rfq). A cell the pool would take gets a quote SIGNED by Aspire's quote key:
// one price per SOL plus a liquidity cap, fillable by many takers at any whole-lot size until the strike's bucket is used.
// The signed quotes live in their own bounded store (signer.ts), never in the RFQ book.
// The worker honours a signed quote off-chain; the on-chain program does not check the signature.
import type { OptKind, RfqQuote, RfqRequest } from "./rfq.js";
import type { SignedQuoteBody } from "./signer.js";

export const BOARD_DEFAULT_SIZE = 0.1;
export const BOARD_CACHE_MS = 30_000;
export const BOARD_STRIKES_PER_SIDE = 5;
export const BOARD_LIQUIDITY_USD = 20;
export const BOARD_MAX_DRIFT_BPS = 50;
export const BOARD_MIN_TAKE_SOL = 0.05;
export const BOARD_MAX_TAKE_SOL = 1;
export const BOARD_TAKER_SHARE_BPS = 5000;
export const BOARD_WINDOW_SECS = 900;
/** The pool never pays more than this share of notional (bps); the signed price is clamped to it. */
export const BOARD_MAX_PREMIUM_BPS = 150;

export interface BoardCell {
  type: OptKind;
  strike: number;
  /** USD per SOL the requester receives for selling this option to the pool; null when the pricer could not price it. */
  pricePerSolUsd: number | null;
  /** true only when the pool would take it now (the take route returns the devnet plan). */
  accepted: boolean;
  /** Why the pool refuses, or why the cell could not be priced. Empty when accepted. */
  reasons: string[];
  /** Total liquidity per strike, USD of notional. */
  capUsd: number;
  /** Liquidity left in this strike, USD of notional (the GET /board route refreshes it live). */
  remainingUsd: number;
  /** Smallest and largest single take in SOL (whole 0.01 lots). */
  minSize: number;
  maxSize: number;
  /** Firm quote signed by Aspire; present only for cells the pool would take (and while the signed store has room). */
  quote?: SignedQuoteBody;
  /** Ed25519 signature (base58) over the canonical quote message. */
  signature?: string;
}

export interface Board {
  expiry: number;
  spot: number;
  generatedAt: number;
  /** Signer public key (base58); verify each cell's signature against it. */
  signer: string;
  /** Liquidity per strike in USD of notional, and the largest spot move (bps) a take tolerates since signing. */
  liquidityUsd: number;
  maxDriftBps: number;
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

export type CellSigner = (c: { type: OptKind; strike: number; expiry: number; pricePerSolUsd: number; minSize: number; maxSize: number; capNotionalUsd: number; spotAtSign: number }) => { quote: SignedQuoteBody; signature: string } | { error: string };

export interface BoardParams {
  expiry: number;
  spot: number;
  nowMs: number;
  signer?: string;
  unsignedReason?: string;
  /** Smallest and largest single take in SOL. */
  minSize: number;
  maxTake: number;
  /** Total liquidity per strike (USD notional), for display. */
  capUsd: number;
  maxDriftBps: number;
  /** USD of notional still takeable at this strike (bucket remaining, already clamped by the pool's headroom). */
  remainingUsd: (type: OptKind, strike: number) => number;
}

const lotsOf = (sol: number) => Math.round(sol * 100);

/**
 * Build a board. Each cell is priced at the smallest and the largest take and signs the LOWER price per SOL (hedge lot rounding makes
 * pricing non-linear), clamped to the pool's premium cap. Without `sign` (pricing only, e.g. best-expiry scans) nothing is signed or stored.
 */
export function buildBoard(p: BoardParams, quote: CellQuoter, sign?: CellSigner): Board {
  let notice: string | undefined;
  const { puts, calls } = boardStrikes(p.spot);
  const spotAtSign = Math.round(p.spot * 100) / 100;
  const minLots = lotsOf(p.minSize), maxTakeLots = lotsOf(p.maxTake);
  const cell = (type: OptKind, strike: number): BoardCell => {
    const strikeCents = Math.round(strike * 100);
    const remaining = Math.max(0, p.remainingUsd(type, strike));
    const remCents = Math.floor(remaining * 100 + 1e-6);
    const maxLots = Math.min(maxTakeLots, Math.floor((remCents * 100) / strikeCents));
    const base = { type, strike, capUsd: p.capUsd, remainingUsd: remCents / 100, minSize: p.minSize, maxSize: Math.max(maxLots, minLots) / 100 };
    const priceAt = (lots: number): RfqQuote | { error: string } => {
      try { return quote({ structure: "vanilla", type, strikes: [strike], expiry: p.expiry, size: lots / 100, direction: "sell" }); }
      catch (e) { return { error: `quote failed: ${(e as Error).message}` }; }
    };
    const used = maxLots < minLots;
    const lo = priceAt(minLots);
    if ("error" in lo) return { ...base, pricePerSolUsd: null, accepted: false, reasons: [lo.error] };
    const hi = used || maxLots === minLots ? lo : priceAt(maxLots);
    if ("error" in hi) return { ...base, pricePerSolUsd: null, accepted: false, reasons: [hi.error] };
    // Never promise more than the pool itself would pay: the lower of the RFQ price and the pool's own premium, per SOL, at both ends.
    const perSol = (r: RfqQuote, lots: number) => {
      const poolPremium = r.execution.pool?.premiumUsd;
      const raw = poolPremium != null ? Math.min(-r.netPremiumUsd, poolPremium) : -r.netPremiumUsd;
      return Math.floor((raw * 1e6 * 100) / lots);
    };
    const priceMicro = Math.min(Math.min(perSol(lo, minLots), perSol(hi, used ? minLots : maxLots)), strikeCents * BOARD_MAX_PREMIUM_BPS);
    const out: BoardCell = { ...base, pricePerSolUsd: Math.max(priceMicro, 0) / 1e6, accepted: false, reasons: [] };
    const refused = [lo, hi].find((r) => !r.execution.onchain);
    if (used) { out.reasons = ["liquidity used"]; return out; }
    if (refused) { out.reasons = refused.execution.pool?.reasons.length ? refused.execution.pool.reasons : [refused.execution.reason]; return out; }
    out.accepted = true;
    if (!sign && p.unsignedReason) { notice = p.unsignedReason; out.reasons = [p.unsignedReason]; return out; }
    if (sign) {
      if (!(priceMicro > 0)) { out.accepted = false; out.reasons = ["price rounds to zero"]; return out; }
      const s = sign({ type, strike, expiry: p.expiry, pricePerSolUsd: priceMicro / 1e6, minSize: p.minSize, maxSize: maxLots / 100, capNotionalUsd: remCents / 100, spotAtSign });
      if ("error" in s) { notice = s.error; out.reasons = [`not signed: ${s.error}`]; }
      else { out.quote = s.quote; out.signature = s.signature; }
    }
    return out;
  };
  const pc = puts.map((k) => cell("put", k)), cc = calls.map((k) => cell("call", k));
  return { expiry: p.expiry, spot: p.spot, generatedAt: p.nowMs, signer: p.signer ?? "", liquidityUsd: p.capUsd, maxDriftBps: p.maxDriftBps, refreshAt: p.nowMs + BOARD_CACHE_MS, ...(notice ? { notice } : {}), puts: pc, calls: cc };
}

/** Listed expiry with the most cells the pool would take right now (ties: the default-Friday rule, then the earliest). Falls back to the default rule when nothing prices. */
export function pickBestExpiry(nowMs: number, counts: { expiry: number; accepted: number; total: number }[]): { expiry: number; accepted: number; total: number; fallback: boolean } {
  const def = defaultBoardExpiry(nowMs);
  const best = [...counts].sort((a, b) => b.accepted - a.accepted || (a.expiry === def ? -1 : b.expiry === def ? 1 : 0) || a.expiry - b.expiry)[0];
  if (!best || best.accepted === 0) return { expiry: def, accepted: counts.find((c) => c.expiry === def)?.accepted ?? 0, total: counts.find((c) => c.expiry === def)?.total ?? 0, fallback: true };
  return { ...best, fallback: false };
}

/** Per-expiry cache, bounded to BOARD_MAX_CACHED entries. Concurrent callers share one build; a board past `refreshAt` is never served. */
export class BoardCache {
  private m = new Map<number, { board: Board; at: number }>();
  private inflight = new Map<number, Promise<Board>>();
  constructor(private now: () => number = Date.now, private ttlMs = BOARD_CACHE_MS) {}

  async get(expiry: number, build: () => Promise<Board>): Promise<Board> {
    const hit = this.m.get(expiry);
    const t = this.now();
    if (hit && t - hit.at < this.ttlMs && t < hit.board.refreshAt) return hit.board;
    const running = this.inflight.get(expiry);
    if (running) return running;
    const p = build().then((board) => {
      this.m.set(expiry, { board, at: this.now() });
      if (this.m.size > BOARD_MAX_CACHED) this.m.delete(this.m.keys().next().value!);
      return board;
    }).finally(() => this.inflight.delete(expiry));
    this.inflight.set(expiry, p);
    return p;
  }
}
