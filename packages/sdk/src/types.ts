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

// ---------------- Standing board (signed liquidity) ----------------
/** GET /v1/board query. `expiry` must be a listed one (default: the listed expiry with the most takeable cells). */
export interface BoardParams {
  /** unix secs */
  expiry?: number;
}

/**
 * A quote signed by Aspire's quote key: one price per SOL and a liquidity cap, takeable by many wallets at any whole-lot size
 * from `minSize` to `maxSize` until its strike's liquidity is used. `strike`, sizes, `capNotionalUsd` and `spotAtSign` are whole cents / 0.01-SOL lots
 * and `pricePerSolUsd` whole micro-USD (the signed message uses these integers). Honoured by the worker off-chain until `validUntil`; the on-chain program does not check the signature.
 */
export interface SignedQuote {
  v: 2;
  quoteId: string;
  asset: "SOL";
  type: OptionSide;
  strike: number;
  /** unix secs */
  expiry: number;
  /** The requester sells the option to Aspire's pool. */
  direction: "sell";
  /** USD per SOL the requester receives, exactly. A take of `size` SOL pays floor(pricePerSolUsd x size) to the micro-USD. */
  pricePerSolUsd: number;
  /** SOL: smallest and largest single take. */
  minSize: number;
  maxSize: number;
  /** USD of notional (strike x size) left in this strike's liquidity when signed. */
  capNotionalUsd: number;
  /** SOL spot in USD when signed; a take is refused if spot has moved more than the board's `maxDriftBps` since. */
  spotAtSign: number;
  /** unix ms */
  validUntil: number;
  /** Signer public key, base58. */
  signer: string;
}

/** POST /v1/board/take body: a quote and signature exactly as returned by the board, plus the size to take. */
export interface BoardTakeParams {
  quote: SignedQuote;
  /** base58 Ed25519 signature */
  signature: string;
  /** Base58 public key of the wallet that will create the plan. */
  taker: string;
  /** SOL, a whole number of 0.01 lots between the quote's `minSize` and `maxSize`. */
  size: number;
}

/** One "sell to the pool" cell. `quote` + `signature` exist only when the pool would take it (and the signed store had room). */
export interface BoardCell {
  type: OptionSide;
  strike: number;
  /** USD per SOL the requester receives; null when the pricer could not price this cell (see `reasons`). */
  pricePerSolUsd: number | null;
  /** true only if the pool would take it now. */
  accepted: boolean;
  /** Pool refusal or pricing failure; empty when accepted. "liquidity used" means this strike has no room left for the minimum take. */
  reasons: string[];
  /** Liquidity per strike and what is left now, USD of notional. */
  capUsd: number;
  remainingUsd: number;
  /** SOL: smallest and largest single take. */
  minSize: number;
  maxSize: number;
  quote?: SignedQuote;
  signature?: string;
}

/** Standing board: puts below spot and calls above it. Quotes are re-signed about every 30 s; each stays takeable until its own `validUntil`, and all of them draw on the same per-strike liquidity. */
export interface Board {
  expiry: number;
  spot: number;
  /** unix ms */
  generatedAt: number;
  /** Signer public key (base58). */
  signer: string;
  /** Liquidity per strike in USD of notional. */
  liquidityUsd: number;
  /** Largest spot move (bps) a take tolerates since signing. */
  maxDriftBps: number;
  /** unix ms; a fresh set is signed after this. */
  refreshAt: number;
  /** Set when quotes could not be signed (for example the signed store is full). */
  notice?: string;
  puts: BoardCell[];
  calls: BoardCell[];
}

/** POST /v1/board/take result. `next.plan.premiumUsd` is the signed price for `size`; `minPremiumBpsPerDay` is that price in whole bps per day (rounded down). */
export interface BoardTake {
  quote: SignedQuote;
  signature: string;
  /** The wallet the plan is for. */
  taker: string;
  /** unix ms */
  takenAt: number;
  /** SOL taken. */
  size: number;
  /** USD the requester receives for `size`, exactly floor(pricePerSolUsd x size) in micro-USD. */
  premiumUsd: number;
  /** USD of notional left in this strike's liquidity after this take. */
  remainingUsd: number;
  next: {
    network: "devnet";
    plan: { owner: string; side: "buy" | "sell"; strike: number; size: number; expiry: number; premiumUsd: number; minPremiumBpsPerDay: number };
    priceNote: string;
    note: string;
  };
}

/** GET /v1/board/signer */
export interface BoardSigner { publicKey: string; scheme: "ed25519"; message: string; quoteTtlSecs: number }

/** GET /v1/board/best */
export interface BoardBest {
  expiry: number;
  accepted: number;
  total: number;
  /** true when nothing priced and the first-Friday rule was used. */
  fallback: boolean;
  size: number;
  byExpiry: { expiry: number; accepted: number; total: number }[];
}
