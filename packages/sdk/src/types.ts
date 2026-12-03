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

// ---------------- RFQ ----------------
export type RfqStructure = "vanilla" | "vertical" | "butterfly" | "condor" | "iron_condor";

/** POST /v1/rfq body. Strikes ascending: vanilla 1, vertical 2, butterfly 3 (equal wings), condor / iron_condor 4. */
export interface RfqParams {
  structure: RfqStructure;
  /** put or call; omit for iron_condor (puts below, calls above). */
  type?: OptionSide;
  strikes: number[];
  /** unix secs */
  expiry: number;
  /** SOL per structure */
  size: number;
  /** buy = hold the legs as listed (debit spread, long fly/condor, credit iron condor); sell flips every leg. Default buy. */
  direction?: "buy" | "sell";
}

export interface RfqLeg {
  kind: OptionSide;
  strike: number;
  /** Signed contracts per structure (requester's side). */
  qty: number;
  side: "long" | "short";
  iv: number;
  fairIv: number;
  premiumUsd: number;
  deltaPerUnit: number;
}

/** A firm RFQ quote, honoured by Aspire's worker until `expiresAt` (30 s). */
export interface RfqQuote {
  id: string;
  status: "live" | "expired" | "accepted";
  /** unix ms */
  quotedAt: number;
  /** unix ms */
  expiresAt: number;
  acceptedAt: number | null;
  request: Required<Omit<RfqParams, "type">> & { type?: OptionSide };
  legs: RfqLeg[];
  spot: number;
  tYears: number;
  /** Positive = requester pays; negative = requester receives a credit. */
  netPremiumUsd: number;
  fairNetPremiumUsd: number;
  /** null = unbounded */
  maxGainUsd: number | null;
  maxLossUsd: number | null;
  breakevens: number[];
  requesterDeltaSol: number;
  aspireDeltaChangeSol: number;
  /** Phoenix SOL-PERP position that offsets Aspire's side (simulated at Phoenix mainnet prices). */
  hedge: { perpSol: number; lots: number; notionalUsd: number; feeUsd: number; capped: boolean; mark: number };
  /** Only a vanilla the requester sells can execute on-chain (devnet); everything else is quote and risk only. */
  execution: { onchain: boolean; network: "devnet" | null; reason: string; pool?: { accepted: boolean; premiumUsd: number | null; reasons: string[] } };
}

/** POST /v1/rfq/:id/accept (only for on-chain-executable quotes). */
export interface RfqAccept {
  quote: RfqQuote;
  next: { network: "devnet"; plan: { side: "buy" | "sell"; strike: number; size: number; expiry: number }; note: string };
}

// ---------------- Standing board ----------------
/** GET /v1/board query. Both optional: expiry must be a listed one (default: first Friday 08:00 UTC at least 2.5 days out); size 0.01 to 10 SOL in 0.01 lots, default 0.1. */
export interface BoardParams {
  /** unix secs */
  expiry?: number;
  /** SOL per option */
  size?: number;
}

/** POST /v1/board/take body: re-prices one cell and returns the accepted quote plus the devnet plan. */
export interface BoardTakeParams {
  expiry: number;
  size: number;
  type: OptionSide;
  strike: number;
}

/** One indicative "sell to the pool" cell. Prices are shared and cached; `takeBoard` re-prices and may differ slightly. */
export interface BoardCell {
  type: OptionSide;
  strike: number;
  /** USD the requester receives; null when the pricer could not price this cell (see `reasons`). */
  premiumUsd: number | null;
  /** true only if the pool would take it now. */
  accepted: boolean;
  /** Pool refusal or pricing failure; empty when accepted. */
  reasons: string[];
  /** Requester delta in SOL for this size; null when unpriced. */
  deltaSol: number | null;
}

/** Standing board: indicative cached prices for puts below spot and calls above it. Nothing is stored until a cell is taken. */
export interface Board {
  expiry: number;
  spot: number;
  size: number;
  /** unix ms */
  generatedAt: number;
  /** unix ms; after this the board is stale. */
  validUntil: number;
  puts: BoardCell[];
  calls: BoardCell[];
}
