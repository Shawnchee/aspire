// Wires the Aspire hedge keeper and public API into the worker. Env (all optional):
//   HEDGE_ENABLED=0 disables it · HEDGE_KILL_SWITCH=1 (or the file worker/data/KILL) flattens and stops hedging
//   HEDGE_BAND_SOL (0.05) · HEDGE_RATIO (1) · HEDGE_MAX_NOTIONAL_USD (≤ 100) · HEDGE_LEDGER_FILE (worker/data/hedge-ledger.json)
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SnapshotCache } from "../chain/snapshot-cache.js";
import type { Scheduler } from "../loops/scheduler.js";
import type { Pricer } from "../pricer/index.js";
import { priceOption } from "../pricer/consensus.js";
import { createPhoenixReader } from "../phoenix/client.js";
import { aspireRoutes } from "../http/aspire.js";
import { HedgeKeeper } from "./keeper.js";
import { FileLedgerStore } from "./ledger.js";
import { logger } from "../log.js";

const log = logger("hedge");
const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data");
const envNum = (n: string, def: number) => { const v = Number(process.env[n]); return Number.isFinite(v) && process.env[n] !== "" && process.env[n] !== undefined ? v : def; };

export function startHedge(o: { sched: Scheduler; snapshots: SnapshotCache; pricer: Pricer }) {
  const enabled = (process.env.HEDGE_ENABLED ?? "1") === "1";
  const phoenix = createPhoenixReader();
  const venues = () => o.pricer.get("SOL")?.snapshots ?? [];
  const price = (type: "put" | "call", strike: number, expiryMs: number, size: number, quick: boolean, spot: number) =>
    priceOption({ asset: "SOL", type, strike, expiry: expiryMs, size, quick, spot, now: Date.now() }, venues());

  let keeper: HedgeKeeper | null = null;
  if (enabled) {
    keeper = new HedgeKeeper({
      snapshot: () => o.snapshots.get(),
      phoenix,
      ivAt: (spot) => (kind, strike, expiry) => {
        const r = price(kind, strike, expiry * 1000, 1, expiry - Date.now() / 1000 < 3600, spot);
        return r.ok ? r.fairIv : undefined;
      },
      store: new FileLedgerStore(process.env.HEDGE_LEDGER_FILE ?? path.join(dataDir, "hedge-ledger.json")),
      killSwitch: () => process.env.HEDGE_KILL_SWITCH === "1" || existsSync(path.join(dataDir, "KILL")),
      config: { bandSol: envNum("HEDGE_BAND_SOL", 0.05), hedgeRatio: envNum("HEDGE_RATIO", 1), maxNotionalUsd: envNum("HEDGE_MAX_NOTIONAL_USD", 100) },
    });
    o.sched.add("hedge", 5_000, () => keeper!.tick(), { initialDelayMs: 8_000 });
    log.info("hedge keeper on (simulated fills at Phoenix mainnet prices)", { band: keeper.cfg.bandSol, ratio: keeper.cfg.hedgeRatio, maxNotionalUsd: keeper.cfg.maxNotionalUsd });
  } else log.warn("hedge keeper off (HEDGE_ENABLED=0)");

  const routes = aspireRoutes({
    keeper: () => keeper,
    pool: async () => (await o.snapshots.get().catch(() => o.snapshots.peek()))?.pool ?? null,
    spot: async () => keeper?.status().mark ?? (await phoenix.markPrice("SOL")).mark,
    price,
  });
  return { keeper: () => keeper, routes };
}
