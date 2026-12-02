# @aspire/sdk

TypeScript client for the Aspire public API: what Aspire's devnet options pool would pay for an option, the pool's net delta, and the status of its SOL-PERP hedge. Zero runtime dependencies (uses global `fetch`, Node 18+ or any browser).

> **The hedge is simulated.** The keeper sizes a real hedge from the real devnet pool, but fills are simulated at **Phoenix mainnet live prices** (mark, 3.5 bps taker fee, real funding). No mainnet transactions. Every hedge response carries `mode: "simulated"` and `venue: "phoenix-mainnet-prices"`; show that label in any UI.

All numbers come from rules (Black-Scholes, pool caps, band rebalancing). No LLM sets a price or a size.

## Install (in this monorepo)

```bash
pnpm add @aspire/sdk --workspace --filter <your-package>
```

## Usage

```ts
import { AspireClient, AspireApiError } from "@aspire/sdk";

const aspire = new AspireClient({ baseUrl: "http://127.0.0.1:8787" });
const expiry = Math.floor(Date.now() / 1000) + 3 * 86400;
const q = await aspire.quote({ side: "put", strike: 70, size: 0.5, expiry });
console.log(q.accepted ? `pool pays $${q.premiumUsd}` : `rejected: ${q.reasons.join(", ")}`);
const risk = await aspire.risk();            // pool delta, legs, hedge target
const hedge = await aspire.hedgeStatus();    // hedge.mode === "simulated"
const { text } = await aspire.summary();     // plain-English, deterministic
try { await aspire.fills(20); } catch (e) { if (e instanceof AspireApiError) console.error(e.status, e.serverError); }
```

Methods: `quote`, `risk`, `hedgeStatus`, `fills(limit?)`, `history(limit?)`, `summary`. Errors throw `AspireApiError` with `status` (0 = network error), `path` and the server's `error` string.

### RFQ (option structures)
```ts
const q = await aspire.rfq({ structure: "butterfly", type: "call", strikes: [68, 72, 76], expiry, size: 0.5 });
q.netPremiumUsd; q.maxLossUsd; q.breakevens; q.hedge.perpSol; q.execution.onchain; // firm until q.expiresAt (30 s)
if (q.execution.onchain) await aspire.acceptRfq(q.id); // returns the devnet plan to create; signs nothing
```
Only a vanilla the requester sells executes on-chain (devnet). Spreads, butterflies and condors are quote and risk only.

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
