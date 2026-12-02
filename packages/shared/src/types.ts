// TS mirrors of the on-chain accounts, enums, args, events, errors — derived from the generated IDL
// so they can never drift. Anchor TS decodes enums as `{ buy: {} }` objects; helpers below convert.
import type { IdlAccounts, IdlTypes, IdlEvents } from "@anchor-lang/core";
// The generated IDL type keeps the deployed program's crate name; alias it for TS use.
import type { Bide as AspireIdl } from "./idl/bide.js";

export type { AspireIdl };
export type ConfigAccount = IdlAccounts<AspireIdl>["config"];
export type AssetAccount = IdlAccounts<AspireIdl>["asset"];
export type PlanAccount = IdlAccounts<AspireIdl>["plan"];
export type RoundAccount = IdlAccounts<AspireIdl>["round"];
export type EpochAccount = IdlAccounts<AspireIdl>["epoch"];
export type PoolAccount = IdlAccounts<AspireIdl>["pool"];

export type CreatePlanArgs = IdlTypes<AspireIdl>["createPlanArgs"];
export type OpenRoundArgs = IdlTypes<AspireIdl>["openRoundArgs"];
export type UpdatePlanArgs = IdlTypes<AspireIdl>["updatePlanArgs"];
export type AssetParams = IdlTypes<AspireIdl>["assetParams"];
export type PoolParams = IdlTypes<AspireIdl>["poolParams"];

export type AspireEvents = IdlEvents<AspireIdl>;

// ---- enums (variant order == on-chain u8 discriminant) ----
export const SIDES = ["buy", "sell", "wheel"] as const;
export type SideName = (typeof SIDES)[number];
export const PHASES = ["accumulate", "exit"] as const;
export const PLAN_STATUSES = ["active", "filled", "closed"] as const;
export const ROUND_KINDS = ["put", "call"] as const;
export const ROUND_STATUSES = ["auction", "live", "cancelled", "resolved", "settled", "unwound"] as const;
export type RoundStatusName = (typeof ROUND_STATUSES)[number];
export const EPOCH_KINDS = ["std", "quick"] as const;
export type EpochKindName = (typeof EPOCH_KINDS)[number];
export const EPOCH_STATUSES = ["open", "sampling", "resolved", "failed"] as const;
export const EXERCISED = { unknown: 0, no: 1, yes: 2 } as const;

/** `{ buy: {} }` → "buy" */
export function enumName<T extends string>(v: Record<string, unknown>): T {
  return Object.keys(v)[0] as T;
}
/** "buy" → `{ buy: {} }` (for instruction args) */
export function enumArg<T extends string>(name: T): Record<T, Record<string, never>> {
  return { [name]: {} } as Record<T, Record<string, never>>;
}

/** Byte offset of Round.status in account data (for getProgramAccounts memcmp). */
// discriminator 8 + plan 32 + asset 32 + round_index 4 + kind 1 + strike 8 + size 8 + notional 8 + epoch 32
// + expiry 8 + auction_start 8 + auction_secs 4 + pool_delay_secs 4 + rent_payer 32 + premium_start 8
// + premium_floor 8 + spot_at_open 8 + maker 32 + maker_is_pool 1 + premium_paid 8 + fee_paid 8
// + exercised 1 + settle_price 8 + memo_hash 32
export const ROUND_STATUS_OFFSET = 8 + 32 + 32 + 4 + 1 + 8 + 8 + 8 + 32 + 8 + 8 + 4 + 4 + 32 + 8 + 8 + 8 + 32 + 1 + 8 + 8 + 1 + 8 + 32;
/** Byte offset of Round.plan (memcmp by plan). */
export const ROUND_PLAN_OFFSET = 8;
/** Byte offset of Plan.owner (memcmp by owner). */
export const PLAN_OWNER_OFFSET = 8;

// ---- errors (BUILD §3.4 + additions), code = 6000 + index ----
export const ASPIRE_ERRORS = [
  "EpochNotOpen", "OutsideAuctionWindow", "EpochNotResolved", "GraceNotElapsed", "PlanNotExpired", "Paused",
  "PlanPaused", "AssetDisabled", "StrikeOutOfBounds", "StrikeOffTick", "SizeTooLarge", "ExpiryOutOfBounds",
  "RateLimited", "PremiumBelowUserMin", "AuctionParamsInvalid", "ActiveRoundExists", "WrongStatus", "AuctionOver",
  "PoolWindowNotReached", "SpotMovedTooMuch", "StalePrice", "PriceConfidenceTooWide", "WrongFeed",
  "BucketOutOfRange", "BucketFilled", "SampleOutsideBucket", "NotEnoughSamples", "NotExpired", "PoolCapExceeded",
  "MathOverflow", "Unauthorized", "FeeTooHigh", "InvalidSchedule", "HorizonOutOfRange", "PoolPaused",
  "InsufficientFreeFunds", "InvalidMint", "ZeroAmount", "EpochFailed", "SettlementPending", "EpochKindMismatch",
  "NotWheelPlan", "WrongPhase", "InvalidAccount", "InvalidLendAccounts", "NotFullyVerified", "InvalidPlanParams",
  "NotImplemented", "RoundTooSmall",
] as const;
export type AspireErrorName = (typeof ASPIRE_ERRORS)[number];
export const ASPIRE_ERROR_BASE = 6000;
export function aspireErrorName(code: number): AspireErrorName | null {
  const i = code - ASPIRE_ERROR_BASE;
  return i >= 0 && i < ASPIRE_ERRORS.length ? ASPIRE_ERRORS[i] : null;
}
/** Extract a Aspire error name from logs / an error message ("custom program error: 0x1770"). */
export function parseAspireError(err: unknown): AspireErrorName | null {
  const s = String((err as { message?: string })?.message ?? err) + " " + ((err as { logs?: string[] })?.logs ?? []).join("\n");
  const m = s.match(/Error Code: (\w+)/);
  if (m && (ASPIRE_ERRORS as readonly string[]).includes(m[1])) return m[1] as AspireErrorName;
  const h = s.match(/custom program error: 0x([0-9a-fA-F]+)/);
  if (h) return aspireErrorName(parseInt(h[1], 16));
  return null;
}

export const EVENT_NAMES = [
  "PlanCreated", "RoundOpened", "RoundTaken", "EpochOpened", "SamplePosted", "EpochResolved", "EpochFailed",
  "RoundResolved", "CollateralWithdrawn", "RoundCancelled", "RoundUnwound", "PlanUpdated", "PlanFlipped",
  "PlanClosed", "PlanExpired", "PoolDeposited", "PoolWithdrawn",
] as const;
