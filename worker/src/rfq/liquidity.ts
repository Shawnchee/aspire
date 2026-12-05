// Liquidity ledger: how much of each strike's signed liquidity has been taken, so many takers can fill one signed price
// until the bucket is used. A bucket is one (expiry, type, strike). Fills count for a rolling window (default 15 min, the
// reservation TTL): after that a fill is on-chain, where the pool's own caps see it, or it never happened, so capacity returns.
// In memory only: a restart forgets it, and the pool's on-chain caps still hold.
export const bucketKey = (expiry: number, type: "put" | "call", strikeCents: number) => `${expiry}|${type}|${strikeCents}`;

interface Fill { bucket: string; taker: string; notionalCents: number; premiumMicro: number; at: number }

export class LiquidityLedger {
  private fills: Fill[] = [];
  constructor(private now: () => number, private windowMs: number, readonly capCents: number) {}

  private live(): Fill[] {
    const t = this.now();
    if (this.fills.some((f) => t - f.at >= this.windowMs)) this.fills = this.fills.filter((f) => t - f.at < this.windowMs);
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
  reserve(bucket: string, taker: string, notionalCents: number, premiumMicro: number): boolean {
    if (!(notionalCents > 0) || this.remainingCents(bucket) < notionalCents) return false;
    this.fills.push({ bucket, taker, notionalCents, premiumMicro, at: this.now() });
    return true;
  }
}
