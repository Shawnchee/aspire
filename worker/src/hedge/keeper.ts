// Hedge keeper: keeps a (simulated) Phoenix SOL-PERP position matched to the devnet pool's net delta.
// Rules only: band-based rebalance, hedge ratio, hard notional cap, halts on stale/missing inputs, kill switch.
// No LLM anywhere in sizing. Fills go to the simulated broker at Phoenix mainnet live prices (see sim-broker.ts).
import type { ChainSnapshot } from "../chain/types.js";
import type { PhoenixReader, PhoenixMarkPrice, PhoenixMarketInfo } from "../phoenix/client.js";
import { poolDelta, hedgeTarget, type IvLookup, type PoolDelta, type HedgeTarget } from "../risk/delta.js";
import { accrueFunding, applyFill, unrealizedUsd } from "./sim-broker.js";
import { emptyLedger, MAX_FILLS, MAX_HISTORY, type FillRow, type LedgerState, type LedgerStore } from "./ledger.js";

export interface HedgeConfig {
  symbol: string;
  hedgeRatio: number;
  scale: number;
  /** Rebalance only when |target − position| ≥ band (SOL). */
  bandSol: number;
  maxNotionalUsd: number;
  /** Halt if Phoenix's price is older than this. */
  maxPhoenixAgeMs: number;
  /** Halt if the devnet snapshot's cluster time lags wall clock by more than this. */
  maxSnapshotLagSecs: number;
  historyEveryMs: number;
}

export const DEFAULT_HEDGE_CONFIG: HedgeConfig = {
  symbol: "SOL", hedgeRatio: 1, scale: 1, bandSol: 0.05, maxNotionalUsd: 100, maxPhoenixAgeMs: 60_000, maxSnapshotLagSecs: 180, historyEveryMs: 60_000,
};

/** Hard ceiling regardless of config (PRD: max hedge notional $100). */
export const HARD_MAX_NOTIONAL_USD = 100;

export interface HedgeDeps {
  snapshot: () => Promise<Pick<ChainSnapshot, "now" | "rounds" | "epochs" | "pool"> | null>;
  phoenix: Pick<PhoenixReader, "markPrice" | "market">;
  /** IV lookup at a given spot (Aspire pricer venue consensus). */
  ivAt: (spot: number) => IvLookup;
  store: LedgerStore;
  killSwitch: () => boolean;
  config?: Partial<HedgeConfig>;
  now?: () => number;
}

export interface HedgeStatus {
  mode: "simulated";
  venue: "phoenix-mainnet-prices";
  symbol: string;
  mark: number | null;
  oracle: number | null;
  fundingRateAnnual: number | null;
  position: { sizeSol: number; entryPrice: number; notionalUsd: number };
  poolDeltaSol: number | null;
  targetSol: number | null;
  netDeltaSol: number | null;
  config: { hedgeRatio: number; bandSol: number; maxNotionalUsd: number; lotSol: number | null; takerFee: number | null; dryRun: true };
  halted: boolean;
  haltReason: string | null;
  killSwitch: boolean;
  pnl: {
    poolPricePnlUsd: number; hedgePricePnlUsd: number; fundingUsd: number; feesUsd: number;
    hedgePnlUsd: number; unhedgedPnlUsd: number; hedgedPnlUsd: number; premiumPaidUsd: number;
  };
  fills: number;
  startedAt: number;
  updatedAt: number;
}

let fillSeq = 0;

export class HedgeKeeper {
  readonly cfg: HedgeConfig;
  private st: LedgerState;
  private now: () => number;
  private last: { mark?: PhoenixMarkPrice; market?: PhoenixMarketInfo; delta?: PoolDelta; target?: HedgeTarget; premiumPaidUsd: number; halt: string | null; kill: boolean; at: number } = { premiumPaidUsd: 0, halt: "starting", kill: false, at: 0 };

  constructor(private d: HedgeDeps) {
    this.cfg = { ...DEFAULT_HEDGE_CONFIG, ...d.config };
    this.cfg.maxNotionalUsd = Math.min(this.cfg.maxNotionalUsd, HARD_MAX_NOTIONAL_USD);
    this.now = d.now ?? Date.now;
    this.st = d.store.load() ?? emptyLedger(this.now());
  }

  get ledger(): Readonly<LedgerState> { return this.st; }
  get risk() { return this.last.delta ? { ...this.last.delta, target: this.last.target } : null; }

  private halt(reason: string) {
    this.last.halt = reason;
    this.last.at = this.now();
  }

  async tick(): Promise<void> {
    const now = this.now();
    const kill = this.d.killSwitch();
    this.last.kill = kill;
    let mark: PhoenixMarkPrice, market: PhoenixMarketInfo;
    try {
      [mark, market] = await Promise.all([this.d.phoenix.markPrice(this.cfg.symbol), this.d.phoenix.market(this.cfg.symbol)]);
    } catch (e) {
      return this.halt(`phoenix read failed: ${(e as Error).message}`);
    }
    this.last.mark = mark;
    this.last.market = market;
    if (!(mark.mark > 0)) return this.halt("phoenix mark missing");
    if (now - mark.timestampMs > this.cfg.maxPhoenixAgeMs) return this.halt(`phoenix price stale (${Math.round((now - mark.timestampMs) / 1000)} s)`);

    // Funding accrues on whatever position we hold, even if we halt below.
    this.st.broker = accrueFunding(this.st.broker, now, mark.mark, mark.fundingRatePerInterval, market.fundingIntervalSeconds);

    const snap = await this.d.snapshot().catch(() => null);
    if (!snap) { this.save(); return this.halt("devnet snapshot unavailable"); }
    const lag = now / 1000 - snap.now;
    if (lag > this.cfg.maxSnapshotLagSecs) { this.save(); return this.halt(`devnet snapshot stale (${Math.round(lag)} s)`); }

    // One price for both legs (Phoenix mark) so hedged vs unhedged compares like with like.
    const spot = mark.mark;
    const delta = poolDelta({ snapshot: snap, spot, iv: this.d.ivAt(spot) });
    this.last.delta = delta;
    this.last.premiumPaidUsd = snap.rounds.filter((r) => r.makerIsPool).reduce((s, r) => s + Number(r.premiumPaid) / 1e6, 0);
    if (!delta.complete) { this.save(); return this.halt(`risk incomplete: ${delta.warnings.join("; ")}`); }

    // Pool price P&L: the delta held over the last interval times the price change.
    if (this.st.lastSpot !== null && this.st.lastPoolDeltaSol !== null) this.st.poolPricePnlUsd += this.st.lastPoolDeltaSol * (spot - this.st.lastSpot);
    this.st.lastSpot = spot;
    this.st.lastPoolDeltaSol = delta.deltaSol;

    const target = kill ? { targetSol: 0, uncappedSol: 0, capped: false } : hedgeTarget(delta, { hedgeRatio: this.cfg.hedgeRatio, scale: this.cfg.scale, maxNotionalUsd: this.cfg.maxNotionalUsd });
    this.last.target = target;
    const pos = this.st.broker.positionSol;
    const diff = target.targetSol - pos;
    const lots = Math.round(diff / market.baseLotUnits);
    const mustFlatten = kill && pos !== 0;
    let traded = false;
    if (lots !== 0 && (Math.abs(diff) >= this.cfg.bandSol || mustFlatten)) {
      const tradeSol = mustFlatten ? -pos : lots * market.baseLotUnits;
      const { state, fill } = applyFill(this.st.broker, tradeSol, mark.mark, market.takerFee);
      this.st.broker = state;
      const row: FillRow = {
        id: `f-${now}-${++fillSeq}`, ts: now, side: fill.side, sizeSol: round(fill.sizeSol, 9), price: fill.price, feeUsd: round(fill.feeUsd, 6),
        positionAfterSol: round(fill.positionAfterSol, 9), targetSol: round(target.targetSol, 9), poolDeltaSol: round(delta.deltaSol, 9),
        reason: kill ? "kill_switch" : target.capped ? "cap" : "rebalance", simulated: true,
      };
      this.st.fills.push(row);
      if (this.st.fills.length > MAX_FILLS) this.st.fills.splice(0, this.st.fills.length - MAX_FILLS);
      traded = true;
    }

    const lastPt = this.st.history[this.st.history.length - 1];
    if (traded || !lastPt || now - lastPt.ts >= this.cfg.historyEveryMs) {
      const p = this.pnl(mark.mark);
      this.st.history.push({ ts: now, spot, poolDeltaSol: delta.deltaSol, hedgeSol: this.st.broker.positionSol, netDeltaSol: delta.deltaSol + this.st.broker.positionSol, unhedgedPnlUsd: p.unhedgedPnlUsd, hedgedPnlUsd: p.hedgedPnlUsd });
      if (this.st.history.length > MAX_HISTORY) this.st.history.splice(0, this.st.history.length - MAX_HISTORY);
    }
    this.last.halt = null;
    this.last.at = now;
    this.save();
  }

  private save() { this.d.store.save(this.st); }

  private pnl(mark: number | undefined) {
    const b = this.st.broker;
    const hedgePricePnlUsd = b.realizedPnlUsd + (mark ? unrealizedUsd(b, mark) : 0);
    const hedgePnlUsd = hedgePricePnlUsd + b.fundingUsd + b.feesUsd;
    const unhedgedPnlUsd = this.st.poolPricePnlUsd;
    return {
      poolPricePnlUsd: unhedgedPnlUsd, hedgePricePnlUsd, fundingUsd: b.fundingUsd, feesUsd: b.feesUsd,
      hedgePnlUsd, unhedgedPnlUsd, hedgedPnlUsd: unhedgedPnlUsd + hedgePnlUsd, premiumPaidUsd: this.last.premiumPaidUsd,
    };
  }

  status(): HedgeStatus {
    const m = this.last.mark;
    const b = this.st.broker;
    const poolDeltaSol = this.last.delta?.complete ? this.last.delta.deltaSol : null;
    return {
      mode: "simulated", venue: "phoenix-mainnet-prices", symbol: this.cfg.symbol,
      mark: m?.mark ?? null, oracle: m?.oracle ?? null, fundingRateAnnual: m?.fundingRateAnnual ?? null,
      position: { sizeSol: b.positionSol, entryPrice: b.entryPrice, notionalUsd: Math.abs(b.positionSol) * (m?.mark ?? b.entryPrice) },
      poolDeltaSol, targetSol: this.last.target?.targetSol ?? null, netDeltaSol: poolDeltaSol === null ? null : poolDeltaSol + b.positionSol,
      config: { hedgeRatio: this.cfg.hedgeRatio, bandSol: this.cfg.bandSol, maxNotionalUsd: this.cfg.maxNotionalUsd, lotSol: this.last.market?.baseLotUnits ?? null, takerFee: this.last.market?.takerFee ?? null, dryRun: true },
      halted: this.last.halt !== null, haltReason: this.last.halt, killSwitch: this.last.kill,
      pnl: this.pnl(m?.mark), fills: this.st.fills.length, startedAt: this.st.startedAt, updatedAt: this.last.at,
    };
  }
}

const round = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp;
