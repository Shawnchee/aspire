// One chain read shared by keeper, makers, mirror and desk tools (avoids hammering RPC).
// A snapshot is 4 getProgramAccounts calls, and the RPC provider limits that method per key (shared by every
// worker on the key), so reads are cached for a few seconds and a failed read is not retried at once.
import type { AspireChain } from "./client.js";
import type { ChainSnapshot } from "./types.js";

const DEFAULT_TTL_MS = Number(process.env.SNAPSHOT_TTL_MS) > 0 ? Number(process.env.SNAPSHOT_TTL_MS) : 5_000;
export const SNAPSHOT_FAIL_BACKOFF_MS = 5_000;

export class SnapshotCache {
  private last: ChainSnapshot | null = null;
  private at = 0;
  private failAt = -Infinity;
  private failErr: Error | null = null;
  private inflight: Promise<ChainSnapshot> | null = null;
  constructor(private chain: AspireChain | null, private ttlMs = DEFAULT_TTL_MS) {}
  setChain(c: AspireChain | null) { this.chain = c; }
  async get(maxAgeMs = this.ttlMs): Promise<ChainSnapshot | null> {
    if (!this.chain) return null;
    if (this.last && Date.now() - this.at < maxAgeMs) return this.last;
    if (this.inflight) return this.inflight;
    if (Date.now() - this.failAt < SNAPSHOT_FAIL_BACKOFF_MS) throw this.failErr ?? new Error("snapshot backing off");
    this.inflight = this.chain.snapshot()
      .then((s) => { this.last = s; this.at = Date.now(); this.failErr = null; return s; })
      .catch((e) => { this.failAt = Date.now(); this.failErr = e as Error; throw e; })
      .finally(() => { this.inflight = null; });
    return this.inflight;
  }
  peek() { return this.last; }
  invalidate() { this.at = 0; }
}
