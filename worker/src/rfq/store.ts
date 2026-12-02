// RFQ quote book: firm quotes live for TTL seconds, in memory. Accepting a quote locks its price for the requester.
// "Firm" means Aspire's worker honours the quoted numbers until expiry; the options program does not enforce it.
import { randomUUID } from "node:crypto";
import type { RfqQuote } from "./rfq.js";

export const RFQ_TTL_SECS = 30;
const MAX_QUOTES = 5_000;

export type RfqStatus = "live" | "expired" | "accepted";

export interface StoredQuote extends RfqQuote {
  id: string;
  quotedAt: number;
  expiresAt: number;
  status: RfqStatus;
  acceptedAt: number | null;
}

export class RfqBook {
  private q = new Map<string, StoredQuote>();
  constructor(private now: () => number = Date.now, private ttlSecs = RFQ_TTL_SECS) {}

  add(quote: RfqQuote): StoredQuote {
    const t = this.now();
    const s: StoredQuote = { ...quote, id: randomUUID(), quotedAt: t, expiresAt: t + this.ttlSecs * 1000, status: "live", acceptedAt: null };
    this.q.set(s.id, s);
    if (this.q.size > MAX_QUOTES) this.q.delete(this.q.keys().next().value!);
    return s;
  }

  get(id: string): StoredQuote | null {
    const s = this.q.get(id);
    if (!s) return null;
    if (s.status === "live" && this.now() > s.expiresAt) s.status = "expired";
    return s;
  }

  accept(id: string): { ok: true; quote: StoredQuote } | { ok: false; code: 404 | 409 | 410; error: string } {
    const s = this.get(id);
    if (!s) return { ok: false, code: 404, error: "unknown quote id" };
    if (s.status === "expired") return { ok: false, code: 410, error: "quote expired; request a new one" };
    if (s.status === "accepted") return { ok: false, code: 409, error: "quote already accepted" };
    s.status = "accepted";
    s.acceptedAt = this.now();
    return { ok: true, quote: s };
  }
}
