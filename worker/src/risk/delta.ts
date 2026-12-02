// Pool net delta (in SOL) from the Aspire pool's vaults, its live option legs and its receivables.
//
// What the pool holds, per the program (programs/bide/src/state.rs Pool, settle.rs release_pool):
//   - wsolVault: free WSOL in the pool vault                                    → delta 1 per SOL
//   - live pool PUT  (pool long the put, escrowed `size` WSOL): ends worth size × max(S, K)
//                                                                               → size × (1 + Δput)
//   - live pool CALL (pool long the call, escrowed K × size USDC): ends worth size × max(S, K)
//                                                                               → size × Δcall
//   - reserved_wsol − Σ live put sizes = WSOL receivable of exercised calls     → delta 1 per SOL
//   - USDC vault, Lend shares, USDC receivables                                 → delta 0
// Live legs past expiry (awaiting resolve) use the epoch settle price if resolved, else spot, with the
// program's exercise rule (put: px < K, call: px > K).
//
// Pure: no I/O. Spot and implied vol are injected so tests (and the keeper) control them.
import type { ChainSnapshot, RoundState } from "../chain/types.js";
import { YEAR_SECS } from "../pricer/bs.js";
import { blackDelta } from "./greeks.js";

export const SOL_DECIMALS = 9;
export const USDC_DECIMALS = 6;
const SOL = 10 ** SOL_DECIMALS;
const USD = 10 ** USDC_DECIMALS;

export type IvLookup = (kind: "put" | "call", strikeUsd: number, expirySecs: number) => number | undefined;

export interface RiskInput {
  snapshot: Pick<ChainSnapshot, "now" | "rounds" | "epochs" | "pool">;
  /** USD per SOL. */
  spot: number;
  iv: IvLookup;
}

export interface LegDelta {
  round: string;
  kind: "put" | "call";
  strikeUsd: number;
  sizeSol: number;
  expiry: number;
  tYears: number;
  /** IV used; undefined for expired legs (intrinsic) or when the lookup failed. */
  iv?: number;
  /** Option delta per unit (Black, r = 0). */
  optionDelta: number;
  /** SOL delta this leg adds to the pool, escrow included. */
  deltaSol: number;
  basis: "black" | "settle_price" | "spot_intrinsic";
}

export interface PoolDelta {
  /** Net pool delta in SOL. Only trust it when `complete` is true. */
  deltaSol: number;
  deltaUsd: number;
  spot: number;
  freeWsolSol: number;
  wsolReceivableSol: number;
  putLegsSol: number;
  callLegsSol: number;
  legs: LegDelta[];
  /** False if any input was missing (no pool, no IV for a live leg). The keeper must not trade on it. */
  complete: boolean;
  warnings: string[];
  at: number;
}

const kindOf = (r: RoundState): "put" | "call" => (r.kind === "Put" ? "put" : "call");

export function poolDelta({ snapshot, spot, iv }: RiskInput): PoolDelta {
  const warnings: string[] = [];
  const pool = snapshot.pool;
  const empty = { deltaSol: 0, deltaUsd: 0, spot, freeWsolSol: 0, wsolReceivableSol: 0, putLegsSol: 0, callLegsSol: 0, legs: [], at: snapshot.now };
  if (!(spot > 0)) return { ...empty, complete: false, warnings: ["no spot price"] };
  if (!pool) return { ...empty, complete: false, warnings: ["pool account not found"] };

  let complete = true;
  const epochs = new Map(snapshot.epochs.map((e) => [e.pubkey, e]));
  const live = snapshot.rounds.filter((r) => r.makerIsPool && r.status === "Live");
  const legs: LegDelta[] = [];
  let putEscrowLamports = 0n;

  for (const r of live) {
    const kind = kindOf(r);
    const strikeUsd = Number(r.strike) / USD;
    const sizeSol = Number(r.size) / SOL;
    const tYears = Math.max(0, (r.expiry - snapshot.now) / YEAR_SECS);
    if (kind === "put") putEscrowLamports += r.size;

    let optionDelta: number;
    let basis: LegDelta["basis"];
    let legIv: number | undefined;
    if (tYears > 0) {
      legIv = iv(kind, strikeUsd, r.expiry);
      if (legIv === undefined || !(legIv > 0)) {
        complete = false;
        warnings.push(`no IV for ${kind} ${strikeUsd} @ ${r.expiry} (round ${r.pubkey})`);
        legIv = undefined;
      }
      optionDelta = legIv === undefined ? 0 : blackDelta(kind, spot, strikeUsd, tYears, legIv);
      basis = "black";
    } else {
      const ep = epochs.get(r.epoch);
      const settled = ep && ep.status === "Resolved" && ep.settlePrice > 0n;
      const px = settled ? Number(ep.settlePrice) / USD : spot;
      optionDelta = blackDelta(kind, px, strikeUsd, 0, 0);
      basis = settled ? "settle_price" : "spot_intrinsic";
      if (!settled) warnings.push(`round ${r.pubkey} expired, awaiting settlement; marked at spot`);
    }
    // Put: the escrowed WSOL (1 per SOL) plus the long put. Call: only the long call (escrow is USDC).
    const deltaSol = kind === "put" ? sizeSol * (1 + optionDelta) : sizeSol * optionDelta;
    legs.push({ round: r.pubkey, kind, strikeUsd, sizeSol, expiry: r.expiry, tYears, iv: legIv, optionDelta, deltaSol, basis });
  }

  const freeWsolSol = Number(pool.wsolVault) / SOL;
  const recv = pool.reservedWsol - putEscrowLamports;
  if (recv < 0n) warnings.push("reserved_wsol below live put escrow; treating receivable as 0");
  const wsolReceivableSol = Number(recv > 0n ? recv : 0n) / SOL;
  const putLegsSol = legs.filter((l) => l.kind === "put").reduce((s, l) => s + l.deltaSol, 0);
  const callLegsSol = legs.filter((l) => l.kind === "call").reduce((s, l) => s + l.deltaSol, 0);
  const deltaSol = freeWsolSol + wsolReceivableSol + putLegsSol + callLegsSol;

  return { deltaSol, deltaUsd: deltaSol * spot, spot, freeWsolSol, wsolReceivableSol, putLegsSol, callLegsSol, legs, complete, warnings, at: snapshot.now };
}

export interface HedgeTargetConfig {
  /** Fraction of pool delta to offset (1 = fully neutral). */
  hedgeRatio: number;
  /** Fixed, labelled scale from devnet pool delta to mainnet hedge size (1 = 1:1). */
  scale: number;
  /** Hard cap on |target| notional, USD. */
  maxNotionalUsd: number;
}

export interface HedgeTarget {
  /** Signed perp position in SOL (negative = short). */
  targetSol: number;
  /** Before the notional cap. */
  uncappedSol: number;
  capped: boolean;
}

/** Perp position that offsets the pool's delta: −delta × ratio × scale, clamped to the notional cap. */
export function hedgeTarget(d: Pick<PoolDelta, "deltaSol" | "spot">, c: HedgeTargetConfig): HedgeTarget {
  const uncappedSol = -d.deltaSol * c.hedgeRatio * c.scale;
  const capSol = d.spot > 0 ? c.maxNotionalUsd / d.spot : 0;
  const targetSol = Math.max(-capSol, Math.min(capSol, uncappedSol));
  return { targetSol: targetSol === 0 ? 0 : targetSol, uncappedSol, capped: Math.abs(uncappedSol) > capSol };
}
