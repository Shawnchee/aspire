// Aspire RFQ: firm quotes for option structures on SOL (vanilla, vertical spread, butterfly, condor, iron condor).
// Pure: implied vols, spot, Phoenix market and the single-option pool check are injected. No LLM anywhere.
//
// Pricing (rules, per leg, Black with r = 0):
//   - the requester's LONG legs are sold by Aspire  → ask IV = fair IV + (fair IV − bid IV)
//   - the requester's SHORT legs are bought by Aspire → bid IV (the pricer's 4-venue consensus bid)
//   so every leg carries the same half-spread the pricer already applies to the pool's bids.
// Risk: Aspire takes the other side of every leg, so its delta change is −(requester delta). The hedge is the Phoenix
// SOL-PERP position that offsets it (lots of 0.01 SOL, taker fee, capped at the keeper's $100 notional).
// Execution: Aspire's options program lets the pool BUY single puts and calls only, so on-chain execution (devnet) exists
// only for a vanilla the requester SELLS. Every other structure is quote-and-risk only, and says so.
import { blackPrice, YEAR_SECS } from "../pricer/bs.js";
import { blackDelta } from "../risk/greeks.js";

export type Structure = "vanilla" | "vertical" | "butterfly" | "condor" | "iron_condor";
export type OptKind = "put" | "call";

export interface RfqRequest {
  structure: Structure;
  /** Option type for vanilla / vertical / butterfly / condor. Ignored for iron_condor (puts below, calls above). */
  type?: OptKind;
  /** Ascending USD strikes: vanilla 1, vertical 2, butterfly 3 (equal wings), condor and iron_condor 4. */
  strikes: number[];
  /** Unix seconds. */
  expiry: number;
  /** SOL per structure. */
  size: number;
  /** buy = requester holds the legs as listed in STRUCTURE_LEGS; sell = all signs flipped. */
  direction: "buy" | "sell";
}

export interface Leg { kind: OptKind; strike: number; qty: number }

export interface PricedLeg extends Leg {
  /** Requester's side of this leg. */
  side: "long" | "short";
  iv: number;
  fairIv: number;
  /** USD for |qty| × size, what the requester pays (long) or receives (short). */
  premiumUsd: number;
  deltaPerUnit: number;
}

export interface Hedge { perpSol: number; lots: number; notionalUsd: number; feeUsd: number; capped: boolean; mark: number }

export interface RfqQuote {
  request: RfqRequest;
  legs: PricedLeg[];
  spot: number;
  tYears: number;
  /** Positive = requester pays Aspire; negative = requester receives (credit). */
  netPremiumUsd: number;
  fairNetPremiumUsd: number;
  /** Requester P&L at expiry, net of premium. null = unbounded. */
  maxGainUsd: number | null;
  maxLossUsd: number | null;
  breakevens: number[];
  requesterDeltaSol: number;
  aspireDeltaChangeSol: number;
  hedge: Hedge;
  execution: { onchain: boolean; network: "devnet" | null; reason: string; pool?: { accepted: boolean; premiumUsd: number | null; reasons: string[] } };
}

export interface RfqDeps {
  spot: number;
  nowSecs: number;
  /** Consensus IVs at a strike/expiry; null when the pricer can't price it (fewer than 2 venues, etc.). */
  ivs: (kind: OptKind, strike: number, expirySecs: number) => { fairIv: number; bidIv: number } | { reason: string } | null;
  market: { mark: number; takerFee: number; lotSol: number; maxNotionalUsd: number };
  /** The single-option pool check (quote.ts) for the one on-chain path. */
  poolCheck?: (kind: OptKind, strike: number, size: number, expiry: number) => { accepted: boolean; premiumUsd: number | null; reasons: string[] };
}

/** Leg templates for direction = buy, in strike order. */
export const STRUCTURE_LEGS: Record<Structure, { count: number; legs: (t: OptKind, k: number[]) => Leg[] }> = {
  vanilla: { count: 1, legs: (t, k) => [{ kind: t, strike: k[0], qty: 1 }] },
  // Debit spread: bull call (long K1, short K2) or bear put (long K2, short K1).
  vertical: { count: 2, legs: (t, k) => (t === "call" ? [{ kind: t, strike: k[0], qty: 1 }, { kind: t, strike: k[1], qty: -1 }] : [{ kind: t, strike: k[0], qty: -1 }, { kind: t, strike: k[1], qty: 1 }]) },
  butterfly: { count: 3, legs: (t, k) => [{ kind: t, strike: k[0], qty: 1 }, { kind: t, strike: k[1], qty: -2 }, { kind: t, strike: k[2], qty: 1 }] },
  condor: { count: 4, legs: (t, k) => [{ kind: t, strike: k[0], qty: 1 }, { kind: t, strike: k[1], qty: -1 }, { kind: t, strike: k[2], qty: -1 }, { kind: t, strike: k[3], qty: 1 }] },
  // Long wings, short body: the requester collects a credit and profits if SOL stays between K2 and K3.
  iron_condor: { count: 4, legs: (_t, k) => [{ kind: "put", strike: k[0], qty: 1 }, { kind: "put", strike: k[1], qty: -1 }, { kind: "call", strike: k[2], qty: -1 }, { kind: "call", strike: k[3], qty: 1 }] },
};

export function parseRfqRequest(b: unknown): RfqRequest | string {
  if (!b || typeof b !== "object") return "body must be a JSON object";
  const o = b as Record<string, unknown>;
  const structure = o.structure as Structure;
  if (!(structure in STRUCTURE_LEGS)) return `structure must be one of ${Object.keys(STRUCTURE_LEGS).join(", ")}`;
  const type = o.type as OptKind | undefined;
  if (structure !== "iron_condor" && type !== "put" && type !== "call") return "type must be put or call";
  const strikes = Array.isArray(o.strikes) ? o.strikes.map(Number) : [];
  const n = STRUCTURE_LEGS[structure].count;
  if (strikes.length !== n || strikes.some((k) => !(k > 0))) return `${structure} needs ${n} positive strike${n > 1 ? "s" : ""}`;
  for (let i = 1; i < strikes.length; i++) if (!(strikes[i] > strikes[i - 1])) return "strikes must be strictly ascending";
  if (structure === "butterfly" && Math.abs(strikes[1] - strikes[0] - (strikes[2] - strikes[1])) > 1e-9) return "butterfly wings must be equal (K2 − K1 = K3 − K2)";
  const expiry = Number(o.expiry), size = Number(o.size);
  if (!Number.isInteger(expiry) || expiry <= 0) return "expiry must be unix seconds";
  if (!(size > 0) || size > 1000) return "size must be in (0, 1000] SOL";
  const direction = o.direction ?? "buy";
  if (direction !== "buy" && direction !== "sell") return "direction must be buy or sell";
  return { structure, type: structure === "iron_condor" ? undefined : type, strikes, expiry, size, direction };
}

export function structureLegs(r: RfqRequest): Leg[] {
  const legs = STRUCTURE_LEGS[r.structure].legs(r.type ?? "call", r.strikes);
  return r.direction === "sell" ? legs.map((l) => ({ ...l, qty: -l.qty })) : legs;
}

const intrinsic = (l: Leg, s: number) => (l.kind === "call" ? Math.max(0, s - l.strike) : Math.max(0, l.strike - s));

/** Requester P&L at expiry per structure (× size), net of the premium paid. Piecewise linear with kinks at strikes. */
export function payoffAnalytics(legs: Leg[], size: number, netPremiumUsd: number) {
  const pnl = (s: number) => legs.reduce((a, l) => a + l.qty * intrinsic(l, s), 0) * size - netPremiumUsd;
  const ks = [...new Set(legs.map((l) => l.strike))].sort((a, b) => a - b);
  const pts = [0, ...ks];
  const vals = pts.map(pnl);
  const slopeUp = legs.reduce((a, l) => a + (l.kind === "call" ? l.qty : 0), 0) * size; // dP/dS beyond the top strike
  const maxGainUsd = slopeUp > 1e-12 ? null : Math.max(...vals);
  const maxLossUsd = slopeUp < -1e-12 ? null : -Math.min(...vals);
  const breakevens: number[] = [];
  const top = ks[ks.length - 1];
  const segs: [number, number][] = pts.slice(0, -1).map((p, i) => [p, pts[i + 1]]);
  for (const [a, b] of segs) {
    const va = pnl(a), vb = pnl(b);
    if (va === 0 && a > 0) breakevens.push(a);
    if ((va < 0 && vb > 0) || (va > 0 && vb < 0)) breakevens.push(a + ((b - a) * -va) / (vb - va));
  }
  if (pnl(top) === 0) breakevens.push(top);
  const vt = pnl(top);
  if (Math.abs(slopeUp) > 1e-12 && vt * slopeUp < 0) breakevens.push(top - vt / slopeUp);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return { maxGainUsd: maxGainUsd === null ? null : r2(maxGainUsd), maxLossUsd: maxLossUsd === null ? null : r2(Math.max(0, maxLossUsd)), breakevens: [...new Set(breakevens.map(r2))].sort((a, b) => a - b) };
}

export function hedgeFor(aspireDeltaChangeSol: number, m: RfqDeps["market"]): Hedge {
  const capSol = m.mark > 0 ? m.maxNotionalUsd / m.mark : 0;
  const raw = -aspireDeltaChangeSol;
  const clamped = Math.max(-capSol, Math.min(capSol, raw));
  const lots = Math.trunc(clamped / m.lotSol);
  const perpSol = Math.round(lots * m.lotSol * 1e9) / 1e9;
  const notionalUsd = Math.abs(perpSol) * m.mark;
  return { perpSol, lots, notionalUsd, feeUsd: notionalUsd * m.takerFee, capped: Math.abs(raw) > capSol, mark: m.mark };
}

export function quoteRfq(req: RfqRequest, d: RfqDeps): RfqQuote | { error: string } {
  if (!(d.spot > 0)) return { error: "no spot price" };
  const tYears = (req.expiry - d.nowSecs) / YEAR_SECS;
  if (!(tYears > 0)) return { error: "expiry is in the past" };
  const legs = structureLegs(req);
  const priced: PricedLeg[] = [];
  for (const l of legs) {
    const v = d.ivs(l.kind, l.strike, req.expiry);
    if (!v || "reason" in v || !(v.fairIv > 0) || !(v.bidIv > 0)) return { error: `pricer cannot price the ${l.kind} ${l.strike} leg${v && "reason" in v ? `: ${v.reason}` : ""}` };
    const long = l.qty > 0;
    const iv = long ? v.fairIv + Math.max(0, v.fairIv - v.bidIv) : v.bidIv;
    const premiumUsd = blackPrice(l.kind, d.spot, l.strike, tYears, iv) * Math.abs(l.qty) * req.size;
    priced.push({ ...l, side: long ? "long" : "short", iv, fairIv: v.fairIv, premiumUsd, deltaPerUnit: blackDelta(l.kind, d.spot, l.strike, tYears, v.fairIv) });
  }
  const netPremiumUsd = priced.reduce((a, l) => a + (l.side === "long" ? l.premiumUsd : -l.premiumUsd), 0);
  const fairNetPremiumUsd = priced.reduce((a, l) => a + Math.sign(l.qty) * blackPrice(l.kind, d.spot, l.strike, tYears, l.fairIv) * Math.abs(l.qty) * req.size, 0);
  const requesterDeltaSol = priced.reduce((a, l) => a + l.qty * l.deltaPerUnit * req.size, 0);
  const aspireDeltaChangeSol = -requesterDeltaSol;
  const { maxGainUsd, maxLossUsd, breakevens } = payoffAnalytics(legs, req.size, netPremiumUsd);
  // Bid/ask on every leg can add up to more than the structure is worth (wide vols, many legs, narrow wings).
  // Then the requester could only lose (or, mirrored, only win): refuse rather than show a one-sided quote.
  if (maxGainUsd !== null && maxGainUsd <= 0) return { error: "no fair two-sided quote: the bid/ask on these legs is wider than the structure is worth; widen the wings or pick another expiry" };
  if (maxLossUsd !== null && maxLossUsd <= 0) return { error: "no quote: the legs as priced would be riskless for the requester" };

  let execution: RfqQuote["execution"];
  if (req.structure === "vanilla" && req.direction === "sell") {
    const kind = legs[0].kind;
    const pool = d.poolCheck?.(kind, legs[0].strike, req.size, req.expiry);
    execution = pool?.accepted
      ? { onchain: true, network: "devnet", reason: `executes as a devnet round: a ${kind === "put" ? "buy" : "sell"} plan at this strike; the pool takes it`, pool }
      : { onchain: false, network: null, reason: pool ? `pool would not take it now: ${pool.reasons.join("; ")}` : "pool state unavailable", pool };
  } else {
    execution = { onchain: false, network: null, reason: "quote and risk only: Aspire's options program lets the pool buy single puts and calls, so this structure cannot settle on-chain yet" };
  }

  return {
    request: req, legs: priced, spot: d.spot, tYears, netPremiumUsd, fairNetPremiumUsd, maxGainUsd, maxLossUsd, breakevens,
    requesterDeltaSol, aspireDeltaChangeSol, hedge: hedgeFor(aspireDeltaChangeSol, d.market), execution,
  };
}
