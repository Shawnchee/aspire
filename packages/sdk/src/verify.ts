// Verify a board quote's signature in the browser or Node (Web Crypto Ed25519, no dependency).
import type { SignedQuote } from "./types.js";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Minimal base58 decoder (Bitcoin alphabet, as Solana uses). Throws on a bad character. */
export function base58Decode(s: string): Uint8Array {
  const bytes: number[] = [];
  for (const ch of s) {
    let carry = ALPHABET.indexOf(ch);
    if (carry < 0) throw new Error("invalid base58 character");
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  for (const ch of s) { if (ch !== "1") break; bytes.push(0); }
  return Uint8Array.from(bytes.reverse());
}

/** The exact string Aspire signs: `aspire-quote:v1|quoteId|SOL|type|strike|expiry|size|sell|premiumUsd|validUntil`. */
export function quoteMessage(q: Pick<SignedQuote, "quoteId" | "type" | "strike" | "expiry" | "size" | "premiumUsd" | "validUntil">): string {
  return `aspire-quote:v1|${q.quoteId}|SOL|${q.type}|${q.strike}|${q.expiry}|${q.size.toFixed(2)}|sell|${q.premiumUsd.toFixed(4)}|${q.validUntil}`;
}

/**
 * True if `signature` is a valid Ed25519 signature by `signerPubkey` over this quote's message, and the quote names that signer.
 * Pass the key from `GET /v1/board/signer` (not the one inside the quote) so a forged quote cannot vouch for itself.
 * This proves the quote came from Aspire; it does not check expiry or whether the quote was already taken.
 */
export async function verifyQuote(quote: SignedQuote, signature: string, signerPubkey: string): Promise<boolean> {
  try {
    if (quote.signer !== signerPubkey) return false;
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) throw new Error("verifyQuote needs Web Crypto (Node 20+ or a modern browser)");
    const key = await subtle.importKey("raw", base58Decode(signerPubkey) as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    return await subtle.verify({ name: "Ed25519" }, key, base58Decode(signature) as BufferSource, new TextEncoder().encode(quoteMessage(quote)) as BufferSource);
  } catch (e) {
    if (e instanceof Error && /needs Web Crypto/.test(e.message)) throw e;
    return false;
  }
}
