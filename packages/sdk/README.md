# @aspire/sdk

TypeScript client for the Aspire public API: what Aspire's devnet options pool would pay for an option, the pool's net delta, and the status of its SOL-PERP hedge. Zero runtime dependencies (uses global `fetch`, Node 18+ or any browser).

> **The hedge is simulated.** The keeper sizes a real hedge from the real devnet pool, but fills are simulated at **Phoenix mainnet live prices** (mark, 3.5 bps taker fee, real funding). No mainnet transactions. Every hedge response carries `mode: "simulated"` and `venue: "phoenix-mainnet-prices"`; show that label in any UI.

All numbers come from rules (Black-Scholes, pool caps, band rebalancing). No LLM sets a price or a size.

## Install (in this monorepo)

```bash
pnpm add @aspire/sdk --workspace --filter <your-package>   # inside this repo; not published to npm
```

## Usage

```ts
import { AspireClient, AspireApiError } from "@aspire/sdk";

const aspire = new AspireClient({ baseUrl: "https://aspire-worker.onrender.com" })   // hosted devnet worker; local: http://127.0.0.1:8787;
const expiry = Math.floor(Date.now() / 1000) + 3 * 86400;
const q = await aspire.quote({ side: "put", strike: 70, size: 0.5, expiry });
console.log(q.accepted ? `pool pays $${q.premiumUsd}` : `rejected: ${q.reasons.join(", ")}`);
const risk = await aspire.risk();            // pool delta, legs, hedge target
const hedge = await aspire.hedgeStatus();    // hedge.mode === "simulated"
const { text } = await aspire.summary();     // plain-English, deterministic
try { await aspire.fills(20); } catch (e) { if (e instanceof AspireApiError) console.error(e.status, e.serverError); }
```

Methods: `quote`, `risk`, `board`, `boardSigner`, `boardBest`, `takeBoard`, `hedgeStatus`, `fills(limit?)`, `history(limit?)`, `summary`. Errors throw `AspireApiError` with `status` (0 = network error), `path` and the server's `error` string.

### RFQ (option structures)
```ts
const q = await aspire.rfq({ structure: "butterfly", type: "call", strikes: [68, 72, 76], expiry, size: 0.5 });
q.netPremiumUsd; q.maxLossUsd; q.breakevens; q.hedge.perpSol; q.execution.onchain; // firm until q.expiresAt (30 s)
if (q.execution.onchain) await aspire.acceptRfq(q.id); // returns the devnet plan to create; signs nothing
```
Only a vanilla the requester sells executes on-chain (devnet). Spreads, butterflies and condors are quote and risk only.

### Standing board (signed liquidity)
```ts
import { AspireClient, verifyQuote } from "@aspire/sdk";
const b = await aspire.board();                         // expiry optional: defaults to the listed expiry with the most takeable cells
const cell = b.puts.find((c) => c.quote);               // puts below spot, calls above; pricePerSolUsd = what you receive per SOL
if (cell) {
  const { publicKey } = await aspire.boardSigner();
  if (await verifyQuote(cell.quote!, cell.signature!, publicKey)) {   // proves the quote came from Aspire
    const t = await aspire.takeBoard({ quote: cell.quote!, signature: cell.signature!, taker: walletPubkey, size: 0.1 }); // whole 0.01 lots, minSize..maxSize
    t.premiumUsd; t.remainingUsd; t.next.plan; t.next.priceNote;      // exact payout, liquidity left, devnet plan; signs nothing
  }
}
```
Each takeable strike has one quote **signed by Aspire's quote key**: a price per SOL and a liquidity cap (20 USDC of notional per strike by default). Many wallets can take it, at any whole-lot size from `minSize` (0.05) to `maxSize` (at most 1 SOL), until the strike's liquidity is used (`remainingUsd` on the cell; 409 `liquidity used` when it does not fit). A take pays `floor(pricePerSolUsd x size)` to the micro-USD. The signature proves the quote came from Aspire's worker. **The worker honours it off-chain; the on-chain options program does not check the signature.** At take time the worker refuses (409) if SOL moved more than `maxDriftBps` (50 = 0.5%) since signing, if one wallet would hold more than half a strike, or if the pool cannot take it now; it never re-prices. Refused or unpriceable cells have `reasons` and no signature. `next.plan.minPremiumBpsPerDay` is the price in whole bps of notional per day (rounded down), because the plan cannot encode an exact USD price; `priceNote` says so. `taker` is the wallet the plan is for; it is not yet proven by a wallet signature. `verifyQuote` checks the quote is canonical, then the signature, using Web Crypto Ed25519 (Node 20+, modern browsers); the message builder is shared with the worker (`@aspire/sdk` re-exports it from `@aspire/shared/quote`). Quotes are `v: 2`; v1 single-use quotes no longer exist.

## Optional: `@aspire/sdk/solana`

Builds an unsigned `take_round` transaction for Aspire's options program (a maker filling an auction round). Requires `@solana/web3.js` and the workspace package `@aspire/shared`; the core entry never imports it.

```ts
import { takeRound } from "@aspire/sdk/solana";
const tx = await takeRound(connection, programId, maker, roundPubkey); // sign and send yourself
```

## Test

```bash
pnpm --filter @aspire/sdk test
```
