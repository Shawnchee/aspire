// Read-only live check: devnet pool delta + Phoenix mainnet SOL market and hedge account. Sends nothing.
// `pnpm --filter @aspire/worker exec tsx src/risk/live.ts [hedgeAuthorityPubkey]`
import { loadAnchorChain } from "../chain/anchor.js";
import { priceOption } from "../pricer/consensus.js";
import { fetchAllVenues } from "../pricer/venues/index.js";
import { createPhoenixReader } from "../phoenix/client.js";
import { poolDelta, hedgeTarget } from "./delta.js";

const HEDGE = process.argv[2] ?? process.env.HEDGE_AUTHORITY;
const phoenix = createPhoenixReader();
const [chain, mark, market, venues] = await Promise.all([loadAnchorChain("risk-live"), phoenix.markPrice("SOL"), phoenix.market("SOL"), fetchAllVenues("SOL")]);
const snapshot = await chain.snapshot();
// Spot: Phoenix's oracle price (mainnet SOL/USD). IV: Aspire's venue consensus at that spot.
const spot = mark.oracle;
const iv = (kind: "put" | "call", strike: number, expiry: number) => {
  const r = priceOption({ asset: "SOL", type: kind, strike, expiry: expiry * 1000, size: 1, quick: expiry - snapshot.now < 3600, spot, now: Date.now() }, venues);
  return r.ok ? r.fairIv : undefined;
};
const d = poolDelta({ snapshot, spot, iv });
const t = hedgeTarget(d, { hedgeRatio: 1, scale: 1, maxNotionalUsd: 100 });

console.log("Phoenix SOL (mainnet)", { mark: mark.mark, oracle: mark.oracle, fundingAnnualPct: +(mark.fundingRateAnnual * 100).toFixed(2), lotSol: market.baseLotUnits, takerFee: market.takerFee, at: new Date(mark.timestampMs).toISOString() });
console.log("Aspire pool (devnet)", {
  complete: d.complete, deltaSol: +d.deltaSol.toFixed(6), deltaUsd: +d.deltaUsd.toFixed(2), freeWsol: d.freeWsolSol, wsolReceivable: d.wsolReceivableSol,
  putLegs: +d.putLegsSol.toFixed(6), callLegs: +d.callLegsSol.toFixed(6), liveLegs: d.legs.length, warnings: d.warnings,
});
console.log("Hedge target (ratio 1, scale 1, cap $100)", { targetSol: +t.targetSol.toFixed(4), lots: Math.round(t.targetSol / market.baseLotUnits), capped: t.capped });
if (HEDGE) {
  const [acct, access] = await Promise.all([phoenix.account(HEDGE), phoenix.access(HEDGE)]);
  console.log("Hedge account (mainnet)", { authority: HEDGE, ...access, state: acct.state, canPlaceMarketOrder: acct.canPlaceMarketOrder, collateralUsd: acct.collateralUsd, positions: acct.positions });
}
