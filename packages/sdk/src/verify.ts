// Verify a board quote's signature in the browser or Node (Web Crypto Ed25519, no dependency).
import { quoteMessage } from "@aspire/shared/quote";
import type { SignedQuote } from "./types.js";

// One message builder, shared with the worker so signer and verifier cannot drift. It returns null for a non-canonical quote.
export { quoteMessage };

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

/**
 * True if `signature` is a valid Ed25519 signature by `signerPubkey` over this quote's message, and the quote names that signer.
 * Pass the key from `GET /v1/board/signer` (not the one inside the quote) so a forged quote cannot vouch for itself.
 * This proves the quote came from Aspire; it does not check expiry or whether the quote was already taken.
 */
export async function verifyQuote(quote: SignedQuote, signature: string, signerPubkey: string): Promise<boolean> {
  try {
    if (quote.signer !== signerPubkey) return false;
    const msg = quoteMessage(quote); // canonical check first: wrong constants, non-UUID id, non-integer encodings -> false
    if (msg === null) return false;
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) throw new Error("verifyQuote needs Web Crypto (Node 20+ or a modern browser)");
    const key = await subtle.importKey("raw", base58Decode(signerPubkey) as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    return await subtle.verify({ name: "Ed25519" }, key, base58Decode(signature) as BufferSource, new TextEncoder().encode(msg) as BufferSource);
  } catch (e) {
    if (e instanceof Error && /needs Web Crypto/.test(e.message)) throw e;
    return false;
  }
}
