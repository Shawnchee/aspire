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
import { loadQuoteSigner, clampTtlSecs } from "../rfq/signer.js";
import { loadKeypair, loadMakerKeypairs } from "../chain/keypairs.js";
import { readEnv } from "../config.js";
import { HedgeKeeper } from "./keeper.js";
import { FileLedgerStore } from "./ledger.js";
import { logger } from "../log.js";
import { nextFridayExpiry } from "../keeper/schedule.js";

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
      // IV for a live leg: the venue consensus at its strike/expiry; if the venues don't list it (short-dated or far
      // OTM), the at-the-money IV at that expiry, then at the next Friday. Delta needs a vol, not a tradeable quote.
      ivAt: (spot) => (kind, strike, expiry) => {
        const quick = expiry - Date.now() / 1000 < 3600;
        const tries: [number, number][] = [[strike, expiry], [Math.round(spot), expiry], [Math.round(spot), nextFridayExpiry(Math.floor(Date.now() / 1000))]];
        for (const [k, e] of tries) {
          const r = price(kind, k, e * 1000, 1, quick, spot);
          if (r.ok) {
            if (k !== strike || e !== expiry) log.debug("iv fallback", { kind, strike, expiry, used: { strike: k, expiry: e } });
            return r.fairIv;
          }
        }
        return undefined;
      },
      store: new FileLedgerStore(process.env.HEDGE_LEDGER_FILE ?? path.join(dataDir, "hedge-ledger.json")),
      killSwitch: () => process.env.HEDGE_KILL_SWITCH === "1" || existsSync(path.join(dataDir, "KILL")),
      config: { bandSol: envNum("HEDGE_BAND_SOL", 0.05), hedgeRatio: envNum("HEDGE_RATIO", 1), maxNotionalUsd: envNum("HEDGE_MAX_NOTIONAL_USD", 100) },
    });
    o.sched.add("hedge", 5_000, () => keeper!.tick(), { initialDelayMs: 8_000 });
    log.info("hedge keeper on (simulated fills at Phoenix mainnet prices)", { band: keeper.cfg.bandSol, ratio: keeper.cfg.hedgeRatio, maxNotionalUsd: keeper.cfg.maxNotionalUsd });
  } else log.warn("hedge keeper off (HEDGE_ENABLED=0)");

  // Dedicated board-quote key. It must not be the keeper or a maker key. Only the public key is logged.
  const forbidden = [loadKeypair("KEEPER_KEYPAIR"), ...loadMakerKeypairs().map((m) => m.kp)].filter((k) => !!k).map((k) => k!.publicKey.toBase58());
  const { signer, ephemeral } = loadQuoteSigner(readEnv("QUOTE_SIGNER_KEY"), forbidden);
  const quoteTtlSecs = clampTtlSecs(readEnv("QUOTE_TTL_SECS"));
  log.info("board quote signer", { publicKey: signer.publicKey, ephemeral, quoteTtlSecs });

  const envPos = (name: string) => { const n = Number(readEnv(name)); return Number.isFinite(n) && n > 0 ? n : undefined; };
  const liquidityUsd = envPos("BOARD_LIQUIDITY_USD"), maxDriftBps = envPos("BOARD_MAX_DRIFT_BPS"), minTakeSol = envPos("BOARD_MIN_TAKE_SOL"), liquidityWindowSecs = envPos("BOARD_LIQUIDITY_WINDOW_SECS");
  const routes = aspireRoutes({
    signer, quoteTtlSecs, liquidityUsd, maxDriftBps, minTakeSol, liquidityWindowSecs, sharedSecret: readEnv("WORKER_SHARED_SECRET"),
    keeper: () => keeper,
    pool: async () => (await o.snapshots.get().catch(() => o.snapshots.peek()))?.pool ?? null,
    feeBps: () => o.snapshots.peek()?.config.feeBps ?? 1000,
    spot: async () => keeper?.status().mark ?? (await phoenix.markPrice("SOL")).mark,
    price,
  });
  return { keeper: () => keeper, routes };
}
