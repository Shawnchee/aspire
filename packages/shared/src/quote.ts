// Aspire board quote: the one place that defines the signed message, shared by the worker (signs, verifies) and the SDK (verifies),
// so the two cannot drift. Pure and dependency-free. The message is built from INTEGERS (strike in cents, sizes in 0.01-SOL lots,
// price in micro-USD per SOL, unix seconds, unix ms), so two different quotes can never produce the same bytes.

export interface SignedQuoteBody {
  v: 2;
  quoteId: string;
  asset: "SOL";
  type: "put" | "call";
  /** USD, a whole number of cents. */
  strike: number;
  /** unix seconds */
  expiry: number;
  /** The requester sells the option to Aspire's pool. */
  direction: "sell";
  /** USD per SOL the requester receives, a whole number of micro-USD. The premium of a take is floor(price x lots / 100). */
  pricePerSolUsd: number;
  /** SOL, whole 0.01-SOL lots: smallest take. */
  minSize: number;
  /** SOL, whole 0.01-SOL lots: largest single take (never below minSize). */
  maxSize: number;
  /** USD notional (strike x size) still available in this strike's bucket when signed, whole cents. */
  capNotionalUsd: number;
  /** SOL spot in USD when signed, whole cents; a take is refused if spot has drifted too far from it. */
  spotAtSign: number;
  /** unix ms; the quote is takeable until this instant. */
  validUntil: number;
  /** Signer public key, base58. */
  signer: string;
}

/** Strict lowercase-or-uppercase UUID (8-4-4-4-12 hex): no `|` or other separator can appear in a quoteId. */
export const QUOTE_ID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export const MESSAGE_FORMAT =
  "aspire-quote:v2|{quoteId}|SOL|{type}|{strikeCents}|{expiry}|sell|{pricePerSolMicroUsd}|{minLots}|{maxLots}|{capCents}|{spotCents}|{validUntil}  " +
  "(quoteId: UUID; strikeCents: strike in USD x 100; expiry: unix seconds; pricePerSolMicroUsd: price per SOL x 1,000,000; minLots/maxLots: size in SOL x 100; " +
  "capCents: remaining notional in USD x 100; spotCents: spot in USD x 100; validUntil: unix ms; all integers; UTF-8 bytes, Ed25519 signature, base58). " +
  "One quote can be taken many times, at any whole-lot size from minLots to maxLots, until its strike's liquidity is used. A take pays floor(pricePerSolMicroUsd x lots / 100) micro-USD.";

const posSafeInt = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
/** `x` scaled by `k` is a positive safe integer that converts back to exactly `x`; returns the integer or null. */
function scaled(x: unknown, k: number): number | null {
  if (typeof x !== "number" || !Number.isFinite(x)) return null;
  const n = Math.round(x * k);
  return posSafeInt(n) && n / k === x ? n : null;
}

/** Premium (micro-USD) of a take of `sizeLots` lots at `priceMicro` micro-USD per SOL. Rounds down. */
export const takePremiumMicro = (priceMicro: number, sizeLots: number): number => Math.floor((priceMicro * sizeLots) / 100);
/** Notional (cents) of a take: strike x size, rounded up. */
export const takeNotionalCents = (strikeCents: number, sizeLots: number): number => Math.ceil((strikeCents * sizeLots) / 100);

/** The integer encodings of a quote, or null if any field is not canonical (also minLots must not exceed maxLots). */
export function canonicalQuote(q: unknown): { strikeCents: number; priceMicro: number; minLots: number; maxLots: number; capCents: number; spotCents: number } | null {
  if (!q || typeof q !== "object") return null;
  const o = q as Record<string, unknown>;
  if (o.v !== 2 || o.asset !== "SOL" || o.direction !== "sell" || (o.type !== "put" && o.type !== "call")) return null;
  if (typeof o.quoteId !== "string" || !QUOTE_ID_RE.test(o.quoteId)) return null;
  if (typeof o.signer !== "string" || o.signer.length === 0) return null;
  if (!posSafeInt(o.expiry) || !posSafeInt(o.validUntil)) return null;
  const strikeCents = scaled(o.strike, 100), priceMicro = scaled(o.pricePerSolUsd, 1_000_000), minLots = scaled(o.minSize, 100), maxLots = scaled(o.maxSize, 100);
  const capCents = scaled(o.capNotionalUsd, 100), spotCents = scaled(o.spotAtSign, 100);
  if (strikeCents === null || priceMicro === null || minLots === null || maxLots === null || capCents === null || spotCents === null) return null;
  if (minLots > maxLots) return null;
  return { strikeCents, priceMicro, minLots, maxLots, capCents, spotCents };
}

/** The exact string that is signed, or null when the quote is not canonical (never sign or verify a non-canonical quote). */
export function quoteMessage(q: unknown): string | null {
  const c = canonicalQuote(q);
  if (!c) return null;
  const o = q as SignedQuoteBody;
  return `aspire-quote:v2|${o.quoteId}|SOL|${o.type}|${c.strikeCents}|${o.expiry}|sell|${c.priceMicro}|${c.minLots}|${c.maxLots}|${c.capCents}|${c.spotCents}|${o.validUntil}`;
}
