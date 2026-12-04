// Quote signer: a dedicated Ed25519 key (Node crypto, no dependency) that signs board quotes.
// The signature proves a quote came from Aspire's worker. The on-chain options program does NOT check it yet:
// the worker honours a signed quote off-chain. This key must never be the keeper or a maker key.
import { createPrivateKey, createPublicKey, randomBytes, randomUUID, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import { utils } from "@anchor-lang/core";
import { MESSAGE_FORMAT, quoteMessage, type SignedQuoteBody } from "@aspire/shared/quote";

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

export { MESSAGE_FORMAT, quoteMessage, type SignedQuoteBody };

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
    const msg = quoteMessage(quote);
    if (msg === null) throw new Error("refusing to sign a non-canonical quote");
    return { quote, signature: bs58.encode(edSign(null, Buffer.from(msg), this.priv)) };
  }

  /** True when the signature is ours and covers exactly these fields. */
  verifyQuote(q: SignedQuoteBody, signature: string): boolean {
    if (q.signer !== this.publicKey) return false;
    const msg = quoteMessage(q); // null for a non-canonical quote: never verifies
    if (msg === null) return false;
    try { return edVerify(null, Buffer.from(msg), this.pub, Buffer.from(bs58.decode(signature))); }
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

export interface StoredSigned {
  quote: SignedQuoteBody;
  signature: string;
  /** (expiry, size) board this quote belongs to. */
  boardKey: string;
  takenAt: number | null;
  /** Wallet that took it (base58), recorded at take time. */
  taker: string | null;
}

/** Live quotes one board can hold: one signed rebuild per 30 s, 10 cells each, for the whole TTL, plus headroom. */
export const signedQuotaPerBoard = (ttlSecs: number, cells = 10, rebuildSecs = 30) => Math.ceil(ttlSecs / rebuildSecs) * cells + cells;

/**
 * Bounded store of issued board quotes. Only EXPIRED quotes are ever purged: a live quote (taken or not) is never evicted, so every
 * quote shown on a board stays takeable until its own validUntil. Each (expiry, size) board has a quota; when the quota or the store
 * is full of live quotes, add() refuses with a reason and the board is served with unsigned prices and that reason.
 */
export class SignedQuoteStore {
  private m = new Map<string, StoredSigned>();
  constructor(private now: () => number = Date.now, readonly cap = 2_000, readonly perBoard = signedQuotaPerBoard(QUOTE_TTL_DEFAULT_SECS)) {}

  get size() { return this.m.size; }

  private purgeExpired() {
    const t = this.now();
    for (const [id, s] of this.m) if (s.quote.validUntil <= t) this.m.delete(id);
  }
  private count(boardKey: string) { let n = 0; for (const s of this.m.values()) if (s.boardKey === boardKey) n++; return n; }

  add(quote: SignedQuoteBody, signature: string, boardKey: string): { ok: true } | { ok: false; reason: string } {
    if (this.m.size >= this.cap || this.count(boardKey) >= this.perBoard) this.purgeExpired();
    if (this.count(boardKey) >= this.perBoard) return { ok: false, reason: "this board's signed-quote quota is full of live quotes" };
    if (this.m.size >= this.cap) return { ok: false, reason: "the signed-quote store is full of live quotes" };
    this.m.set(quote.quoteId, { quote, signature, boardKey, takenAt: null, taker: null });
    return { ok: true };
  }

  get(id: string): StoredSigned | undefined { return this.m.get(id); }
}
