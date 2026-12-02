// Shapes of the worker's public Aspire API (docs/perps-hackathon/API.md). Timestamps are unix ms unless noted.

export type RiskLeg = {
  round: string;
  kind: "put" | "call";
  strikeUsd: number;
  sizeSol: number;
  /** unix secs */
  expiry: number;
  tYears: number;
  iv: number | null;
  optionDelta: number;
  deltaSol: number;
  basis: string;
};

export type Risk = {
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
  /** unix secs */
  at: number;
  target: { targetSol: number; uncappedSol: number; capped: boolean };
};

export type HedgePnl = {
  poolPricePnlUsd: number;
  hedgePricePnlUsd: number;
  fundingUsd: number;
  feesUsd: number;
  hedgePnlUsd: number;
  unhedgedPnlUsd: number;
  hedgedPnlUsd: number;
  premiumPaidUsd: number;
};

export type HedgeStatus = {
  mode: string;
  venue: string;
  symbol: string;
  mark: number | null;
  oracle: number | null;
  fundingRateAnnual: number | null;
  position: { sizeSol: number; entryPrice: number | null; notionalUsd: number };
  poolDeltaSol: number;
  targetSol: number;
  netDeltaSol: number;
  config: { hedgeRatio: number; bandSol: number; maxNotionalUsd: number; lotSol: number; takerFee: number; dryRun: boolean };
  halted: boolean;
  haltReason: string | null;
  killSwitch: boolean;
  pnl: HedgePnl;
  fills: number;
  startedAt: number;
  updatedAt: number;
};

export type Fill = {
  id: string;
  ts: number;
  side: "buy" | "sell";
  sizeSol: number;
  price: number;
  feeUsd: number;
  positionAfterSol: number;
  targetSol: number;
  poolDeltaSol: number;
  reason: string;
  simulated: boolean;
};

export type HistoryPoint = {
  ts: number;
  spot: number;
  poolDeltaSol: number;
  hedgeSol: number;
  netDeltaSol: number;
  unhedgedPnlUsd: number;
  hedgedPnlUsd: number;
};

export type Quote = {
  side: "put" | "call";
  strike: number;
  size: number;
  expiry: number;
  spot: number;
  iv: number | null;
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
  quotedAt: number;
};

export type Summary = { text: string; at: number };
