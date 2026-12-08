// Liquidity ledger: how much of each strike's signed liquidity has been taken, so many takers can fill one signed price
// until the bucket is used. A bucket is one (expiry, type, strike). Fills count for a rolling window (default 15 min, the
// reservation TTL): after that a fill is on-chain, where the pool's own caps see it, or it never happened, so capacity returns.
// In memory only: a restart forgets it, and the pool's on-chain caps still hold.
export const bucketKey = (expiry: number, type: "put" | "call", strikeCents: number) => `${expiry}|${type}|${strikeCents}`;

// releaseAt: a fill whose plan never got used by the keeper frees its capacity then (quote validUntil + a few minutes), so a
// reserve-and-walk-away can lock a bucket only briefly. confirm() (keeper used the reservation) keeps it for the full window.
interface Fill { id: number; bucket: string; taker: string; notionalCents: number; premiumMicro: number; at: number; releaseAt: number; confirmed: boolean }

export class LiquidityLedger {
  private fills: Fill[] = [];
  private seq = 0;
  constructor(private now: () => number, private windowMs: number, readonly capCents: number) {}

  private live(): Fill[] {
    const t = this.now();
    const dead = (f: Fill) => t - f.at >= this.windowMs || (!f.confirmed && t >= f.releaseAt);
    if (this.fills.some(dead)) this.fills = this.fills.filter((f) => !dead(f));
    return this.fills;
  }

  /** Cents of notional still takeable in this bucket. */
  remainingCents(bucket: string): number {
    let used = 0;
    for (const f of this.live()) if (f.bucket === bucket) used += f.notionalCents;
    return Math.max(0, this.capCents - used);
  }

  /** Reserved across all buckets and not yet visible on-chain. */
  pending(): { notionalCents: number; premiumMicro: number } {
    let notionalCents = 0, premiumMicro = 0;
    for (const f of this.live()) { notionalCents += f.notionalCents; premiumMicro += f.premiumMicro; }
    return { notionalCents, premiumMicro };
  }

  /** Cents of this bucket one taker already holds. */
  takerCents(bucket: string, taker: string): number {
    let n = 0;
    for (const f of this.live()) if (f.bucket === bucket && f.taker === taker) n += f.notionalCents;
    return n;
  }

  /** Check the bucket has room and record the fill. Fully synchronous, so two concurrent takes can never both pass. */
  reserve(bucket: string, taker: string, notionalCents: number, premiumMicro: number, releaseAt = Infinity): number | null {
    if (!(notionalCents > 0) || this.remainingCents(bucket) < notionalCents) return null;
    const id = ++this.seq;
    this.fills.push({ id, bucket, taker, notionalCents, premiumMicro, at: this.now(), releaseAt, confirmed: false });
    return id;
  }

  /** A fill still counted against the bucket, or undefined once it expired or was released. */
  liveFill(id: number): { notionalCents: number; premiumMicro: number } | undefined {
    const f = this.live().find((x) => x.id === id);
    return f ? { notionalCents: f.notionalCents, premiumMicro: f.premiumMicro } : undefined;
  }

  /** Free a fill the keeper has not used yet (its wallet retook the same option). A confirmed fill stays counted. */
  release(id: number): void {
    this.fills = this.fills.filter((f) => f.id !== id || f.confirmed);
  }

  /** The keeper used this fill's reservation: keep counting it for the full window (until the pool's on-chain caps see it). */
  /** Returns false if the fill was already released (its liquidity may be re-sold): the caller must not honour the signed price. */
  confirm(id: number): boolean {
    const f = this.live().find((x) => x.id === id);
    if (!f) return false;
    f.confirmed = true;
    return true;
  }
}
