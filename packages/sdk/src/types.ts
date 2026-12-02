// Response types for the Aspire worker API v1. Mirrors docs/perps-hackathon/API.md exactly.
// Numbers: USD in dollars, SOL in whole SOL. Timestamps are unix ms unless noted (secs).

export type OptionSide = "put" | "call";

/** Hedge fills are simulated at Phoenix mainnet live prices. No mainnet transactions. */
export type HedgeMode = "simulated";
export type HedgeVenue = "phoenix-mainnet-prices";

export interface RiskLeg {
  round: string;
  kind: OptionSide;
  strikeUsd: number;
  sizeSol: number;
  /** unix secs */
  expiry: number;
  tYears: number;
  iv: number;
  optionDelta: number;
  deltaSol: number;
  basis: string;
}

export interface HedgeTarget {
  targetSol: number;
  uncappedSol: number;
  capped: boolean;
}

/** GET /v1/risk */
export interface Risk {
  complete: boolean;
  deltaSol: number;
  deltaUsd: number;
  spot: number;
  freeWsolSol: number;
  wsolReceivableSol: number;
  putLegsSol: number;
  callLegsSol: number;
  legs: RiskLeg[];
  warnings: string[];
  /** unix secs (on-chain time) */
  at: number;
  target: HedgeTarget;
}

export interface HedgePosition {
  sizeSol: number;
  entryPrice: number;
  notionalUsd: number;
}

export interface HedgeConfig {
  hedgeRatio: number;
  bandSol: number;
  maxNotionalUsd: number;
  lotSol: number;
  takerFee: number;
  dryRun: boolean;
}

export interface HedgePnl {
  poolPricePnlUsd: number;
  hedgePricePnlUsd: number;
  fundingUsd: number;
  feesUsd: number;
  hedgePnlUsd: number;
  unhedgedPnlUsd: number;
  hedgedPnlUsd: number;
  premiumPaidUsd: number;
}

/** GET /v1/hedge/status. `mode` is always "simulated": fills are priced at Phoenix mainnet, never sent. */
export interface HedgeStatus {
  mode: HedgeMode;
  venue: HedgeVenue;
  symbol: string;
  mark: number;
  oracle: number;
  fundingRateAnnual: number;
  position: HedgePosition;
  poolDeltaSol: number;
  targetSol: number;
  netDeltaSol: number;
  config: HedgeConfig;
  halted: boolean;
  haltReason: string | null;
  killSwitch: boolean;
  pnl: HedgePnl;
  fills: number;
  /** unix ms */
  startedAt: number;
  /** unix ms */
  updatedAt: number;
}

/** GET /v1/hedge/fills item (newest first). */
export interface Fill {
  id: string;
  /** unix ms */
  ts: number;
  side: "buy" | "sell";
  sizeSol: number;
  price: number;
  feeUsd: number;
  positionAfterSol: number;
  targetSol: number;
  poolDeltaSol: number;
  reason: "rebalance" | "kill_switch" | "cap";
  simulated: boolean;
}

/** GET /v1/hedge/history item (oldest first). */
export interface HistoryPoint {
  /** unix ms */
  ts: number;
  spot: number;
  poolDeltaSol: number;
  hedgeSol: number;
  netDeltaSol: number;
  unhedgedPnlUsd: number;
  hedgedPnlUsd: number;
}

export interface QuoteParams {
  side: OptionSide;
  /** USD */
  strike: number;
  /** SOL */
  size: number;
  /** unix secs */
  expiry: number;
}

/** GET /v1/quote: what the pool would pay to buy this option now, and the delta it adds. */
export interface Quote {
  side: OptionSide;
  strike: number;
  size: number;
  /** unix secs */
  expiry: number;
  spot: number;
  iv: number;
  tYears: number;
  fairPremiumUsd: number;
  premiumUsd: number;
  capUsd: number;
  capped: boolean;
  deltaPerUnit: number;
  poolDeltaChangeSol: number;
  hedgeChangeSol: number;
  accepted: boolean;
  reasons: string[];
  /** unix ms */
  quotedAt: number;
}

/** GET /v1/summary. Deterministic template; no LLM sets any number. */
export interface Summary {
  text: string;
  /** unix ms */
  at: number;
}
