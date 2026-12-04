// Aspire board quote: the one place that defines the signed message, shared by the worker (signs, verifies) and the SDK (verifies),
// so the two cannot drift. Pure and dependency-free. The message is built from INTEGERS (strike in cents, size in 0.01-SOL lots,
// premium in micro-USD, unix seconds, unix ms), so two different quotes can never produce the same bytes.

export interface SignedQuoteBody {
  v: 1;
  quoteId: string;
  asset: "SOL";
  type: "put" | "call";
  /** USD, a whole number of cents. */
  strike: number;
  /** unix seconds */
  expiry: number;
  /** SOL, a whole number of 0.01-SOL lots. */
  size: number;
  /** The requester sells the option to Aspire's pool. */
  direction: "sell";
  /** USD the requester receives, a whole number of micro-USD. */
  premiumUsd: number;
  /** unix ms; the quote is takeable until this instant. */
  validUntil: number;
  /** Signer public key, base58. */
  signer: string;
}

/** Strict lowercase-or-uppercase UUID (8-4-4-4-12 hex): no `|` or other separator can appear in a quoteId. */
export const QUOTE_ID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export const MESSAGE_FORMAT =
  "aspire-quote:v1|{quoteId}|SOL|{type}|{strikeCents}|{expiry}|{sizeLots}|sell|{premiumMicroUsd}|{validUntil}  " +
  "(quoteId: UUID; strikeCents: strike in USD x 100; expiry: unix seconds; sizeLots: size in SOL x 100; premiumMicroUsd: premiumUsd x 1,000,000; validUntil: unix ms; " +
  "all integers; UTF-8 bytes, Ed25519 signature, base58)";

const posSafeInt = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
/** `x` scaled by `k` is a positive safe integer that converts back to exactly `x`; returns the integer or null. */
function scaled(x: unknown, k: number): number | null {
  if (typeof x !== "number" || !Number.isFinite(x)) return null;
  const n = Math.round(x * k);
  return posSafeInt(n) && n / k === x ? n : null;
}

/** The integer encodings of a quote (cents, lots, micro-USD), or null if any field is not canonical. */
export function canonicalQuote(q: unknown): { strikeCents: number; sizeLots: number; premiumMicro: number } | null {
  if (!q || typeof q !== "object") return null;
  const o = q as Record<string, unknown>;
  if (o.v !== 1 || o.asset !== "SOL" || o.direction !== "sell" || (o.type !== "put" && o.type !== "call")) return null;
  if (typeof o.quoteId !== "string" || !QUOTE_ID_RE.test(o.quoteId)) return null;
  if (typeof o.signer !== "string" || o.signer.length === 0) return null;
  if (!posSafeInt(o.expiry) || !posSafeInt(o.validUntil)) return null;
  const strikeCents = scaled(o.strike, 100), sizeLots = scaled(o.size, 100), premiumMicro = scaled(o.premiumUsd, 1_000_000);
  if (strikeCents === null || sizeLots === null || premiumMicro === null) return null;
  return { strikeCents, sizeLots, premiumMicro };
}

/** The exact string that is signed, or null when the quote is not canonical (never sign or verify a non-canonical quote). */
export function quoteMessage(q: unknown): string | null {
  const c = canonicalQuote(q);
  if (!c) return null;
  const o = q as SignedQuoteBody;
  return `aspire-quote:v1|${o.quoteId}|SOL|${o.type}|${c.strikeCents}|${o.expiry}|${c.sizeLots}|sell|${c.premiumMicro}|${o.validUntil}`;
}
