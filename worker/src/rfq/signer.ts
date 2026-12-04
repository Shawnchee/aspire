// Quote signer: a dedicated Ed25519 key (Node crypto, no dependency) that signs board quotes.
// The signature proves a quote came from Aspire's worker. The on-chain options program does NOT check it yet:
// the worker honours a signed quote off-chain. This key must never be the keeper or a maker key.
import { createPrivateKey, createPublicKey, randomBytes, randomUUID, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import { utils } from "@anchor-lang/core";

const bs58 = utils.bytes.bs58;
const PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export const QUOTE_VERSION = 1;
export const QUOTE_TTL_DEFAULT_SECS = 120;

/** Quote validity in seconds from QUOTE_TTL_SECS, clamped to 30..300 (default 120). */
export function clampTtlSecs(v: string | number | undefined): number {
  const n = Number(v);
  if (v === undefined || v === "" || !Number.isFinite(n)) return QUOTE_TTL_DEFAULT_SECS;
  return Math.min(300, Math.max(30, Math.round(n)));
}

export interface SignedQuoteBody {
  v: 1;
  quoteId: string;
  asset: "SOL";
  type: "put" | "call";
  strike: number;
  /** unix secs */
  expiry: number;
  /** SOL */
  size: number;
  /** The requester sells the option to Aspire's pool. */
  direction: "sell";
  /** USD the requester receives, exactly. */
  premiumUsd: number;
  /** unix ms; the quote is takeable until this instant. */
  validUntil: number;
  /** Signer public key, base58. */
  signer: string;
}

/** What is signed (UTF-8): fixed field order, strike as a plain decimal without trailing zeros, size with 2 decimals, premium with 4 decimals. */
export const MESSAGE_FORMAT =
  "aspire-quote:v1|{quoteId}|SOL|{type}|{strike}|{expiry}|{size}|sell|{premiumUsd}|{validUntil}  " +
  "(strike: plain decimal, no trailing zeros; expiry: unix seconds; size: 2 decimals; premiumUsd: 4 decimals; validUntil: unix ms; UTF-8, signature is Ed25519 over these bytes, base58)";

export function quoteMessage(q: Pick<SignedQuoteBody, "quoteId" | "type" | "strike" | "expiry" | "size" | "premiumUsd" | "validUntil">): string {
  return `aspire-quote:v1|${q.quoteId}|SOL|${q.type}|${q.strike}|${q.expiry}|${q.size.toFixed(2)}|sell|${q.premiumUsd.toFixed(4)}|${q.validUntil}`;
}

export class QuoteSigner {
  readonly publicKey: string;
  private priv: KeyObject;
  private pub: KeyObject;

  constructor(seed: Uint8Array) {
    if (seed.length !== 32) throw new Error("quote signer seed must be 32 bytes");
    this.priv = createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, seed]), format: "der", type: "pkcs8" });
    this.pub = createPublicKey(this.priv);
    this.publicKey = bs58.encode(this.pub.export({ format: "der", type: "spki" }).subarray(SPKI_PREFIX.length));
  }

  static ephemeral(): QuoteSigner { return new QuoteSigner(randomBytes(32)); }

  /** A 32-byte seed as base58 or a JSON byte array (a 64-byte Solana keypair array is accepted: its first 32 bytes are the seed). */
  static parse(v: string): QuoteSigner {
    const s = v.trim();
    const bytes = s.startsWith("[") ? Uint8Array.from(JSON.parse(s)) : bs58.decode(s);
    if (bytes.length !== 32 && bytes.length !== 64) throw new Error("bad length");
    return new QuoteSigner(bytes.slice(0, 32));
  }

  /** Sign a quote body (fills signer, v and asset into the returned quote). */
  signQuote(q: Omit<SignedQuoteBody, "v" | "asset" | "signer" | "quoteId" | "direction"> & { quoteId?: string }): { quote: SignedQuoteBody; signature: string } {
    const quote: SignedQuoteBody = { v: 1, asset: "SOL", quoteId: q.quoteId ?? randomUUID(), type: q.type, strike: q.strike, expiry: q.expiry, size: q.size, direction: "sell", premiumUsd: q.premiumUsd, validUntil: q.validUntil, signer: this.publicKey };
    const signature = bs58.encode(edSign(null, Buffer.from(quoteMessage(quote)), this.priv));
    return { quote, signature };
  }

  /** True when the signature is ours and covers exactly these fields. */
  verifyQuote(q: SignedQuoteBody, signature: string): boolean {
    if (q.signer !== this.publicKey) return false;
    try { return edVerify(null, Buffer.from(quoteMessage(q)), this.pub, Buffer.from(bs58.decode(signature))); }
    catch { return false; }
  }
}

/**
 * QUOTE_SIGNER_KEY if set (throws, without echoing it, if malformed or if it equals any `forbiddenPubkeys`, e.g. the keeper or maker keys);
 * otherwise an ephemeral key, so quotes from before a restart stop verifying.
 */
export function loadQuoteSigner(raw: string | undefined, forbiddenPubkeys: string[] = []): { signer: QuoteSigner; ephemeral: boolean } {
  let signer: QuoteSigner, ephemeral = false;
  if (raw && raw.trim()) {
    try { signer = QuoteSigner.parse(raw); }
    catch { throw new Error("QUOTE_SIGNER_KEY is SET but not a valid 32-byte seed (base58 or JSON byte array)"); }
  } else { signer = QuoteSigner.ephemeral(); ephemeral = true; }
  if (forbiddenPubkeys.includes(signer.publicKey)) throw new Error("QUOTE_SIGNER_KEY must not be the keeper or a maker key");
  return { signer, ephemeral };
}

// ---------------- signed-quote store (separate from the RFQ book) ----------------

export interface StoredSigned { quote: SignedQuoteBody; signature: string; takenAt: number | null }

/**
 * Bounded store of issued board quotes. Expired entries are dropped first; a live quote is never evicted to make room:
 * when full of live quotes, add() refuses and the board is served without new signatures.
 */
export class SignedQuoteStore {
  private m = new Map<string, StoredSigned>();
  constructor(private now: () => number = Date.now, readonly cap = 2_000) {}

  get size() { return this.m.size; }

  private purge() {
    const t = this.now();
    for (const [id, s] of this.m) if (s.quote.validUntil <= t) this.m.delete(id);
  }

  add(quote: SignedQuoteBody, signature: string): boolean {
    if (this.m.size >= this.cap) this.purge();
    if (this.m.size >= this.cap) return false;
    this.m.set(quote.quoteId, { quote, signature, takenAt: null });
    return true;
  }

  get(id: string): StoredSigned | undefined { return this.m.get(id); }
}
