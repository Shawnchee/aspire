# Aspire public API (worker, v1)

## Quickstart

**Hosted (devnet):** `https://aspire-worker.onrender.com`. It runs on Render's free plan, so the first call after a quiet period can take about 50 s. Locally: `http://127.0.0.1:8787`.

| Way in | Install | First call |
|---|---|---|
| REST | none | `curl https://aspire-worker.onrender.com/v1/board` |
| TypeScript SDK | clone this repo, `pnpm install`; the package is `packages/sdk` (not on npm) | `new AspireClient({ baseUrl: "https://aspire-worker.onrender.com" }).board()` |
| MCP (Claude, agents) | clone this repo, `pnpm install` | `claude mcp add aspire -e ASPIRE_API_URL=https://aspire-worker.onrender.com -- pnpm --silent --dir "$PWD" --filter @aspire/mcp start` |

Main routes: `GET /v1/board` (signed quotes), `POST /v1/board/take`, `POST /v1/rfq` (custom firm quote), `POST /v1/rfq/:id/accept`, `GET /v1/risk`, `GET /v1/hedge/status`. Only a single put or call the user sells executes on devnet. Everything else is quote-only.

Reads are public `GET`, JSON, CORS `*`, and need no secret. The POST routes are listed below.
Numbers are JS numbers (USD in dollars, SOL in whole SOL), timestamps are unix **ms** unless named `*Secs`.

**Hedge mode is `"simulated"`.** The keeper sizes a real hedge from the real devnet pool, but fills are simulated at Phoenix **mainnet** live prices (mark, 3.5 bps taker fee, real hourly funding). No mainnet transactions. Every response that carries hedge data has `mode: "simulated"` and `venue: "phoenix-mainnet-prices"`; UIs must show that label.

## GET /v1/risk
Pool net delta right now.
```json
{
  "complete": true, "deltaSol": 0.3476, "deltaUsd": 25.16, "spot": 72.37,
  "freeWsolSol": 0.3476, "wsolReceivableSol": 0, "putLegsSol": 0, "callLegsSol": 0,
  "legs": [{ "round": "…", "kind": "put", "strikeUsd": 70, "sizeSol": 0.3, "expiry": 1796000000, "tYears": 0.01, "iv": 0.6, "optionDelta": -0.3, "deltaSol": 0.21, "basis": "black" }],
  "warnings": [], "at": 1796210000,
  "target": { "targetSol": -0.3476, "uncappedSol": -0.3476, "capped": false }
}
```
(`legs[].expiry` and `at` are unix secs; on-chain time.)

## GET /v1/hedge/status
```json
{
  "mode": "simulated", "venue": "phoenix-mainnet-prices", "symbol": "SOL",
  "mark": 72.34, "oracle": 72.37, "fundingRateAnnual": 0.0844,
  "position": { "sizeSol": -0.35, "entryPrice": 72.1, "notionalUsd": 25.3 },
  "poolDeltaSol": 0.3476, "targetSol": -0.3476, "netDeltaSol": -0.0024,
  "config": { "hedgeRatio": 1, "bandSol": 0.05, "maxNotionalUsd": 100, "lotSol": 0.01, "takerFee": 0.00035, "dryRun": true },
  "halted": false, "haltReason": null, "killSwitch": false,
  "pnl": {
    "poolPricePnlUsd": -1.2,   "hedgePricePnlUsd": 1.15, "fundingUsd": 0.01, "feesUsd": -0.02,
    "hedgePnlUsd": 1.14,       "unhedgedPnlUsd": -1.2,   "hedgedPnlUsd": -0.06,
    "premiumPaidUsd": 0.0
  },
  "fills": 3, "startedAt": 1796200000000, "updatedAt": 1796210000000
}
```
- `poolPricePnlUsd`: the pool's P&L from SOL price moves since the keeper started (Σ pool delta × Δspot per tick, delta approximation).
- `hedgePricePnlUsd`: perp P&L at mark (realised + unrealised). `fundingUsd`: + received / − paid. `feesUsd`: always ≤ 0.
- `hedgePnlUsd = hedgePricePnlUsd + fundingUsd + feesUsd`. `unhedgedPnlUsd = poolPricePnlUsd`. `hedgedPnlUsd = unhedged + hedge`.
- `premiumPaidUsd`: premiums the pool paid on rounds it holds (from chain), shown separately.

## GET /v1/hedge/fills?limit=50
Newest first. `[{ "id": "f-…", "ts": 1796…, "side": "sell", "sizeSol": 0.35, "price": 72.31, "feeUsd": 0.0089, "positionAfterSol": -0.35, "targetSol": -0.3476, "poolDeltaSol": 0.3476, "reason": "rebalance", "simulated": true }]`
`side`: `buy` | `sell`. `reason`: `rebalance` | `kill_switch` | `cap`.

## GET /v1/hedge/history?limit=500
Oldest first, one point per keeper tick (thinned to ≤ 1/min). `[{ "ts": 1796…, "spot": 72.3, "poolDeltaSol": 0.35, "hedgeSol": -0.35, "netDeltaSol": 0.0, "unhedgedPnlUsd": 0, "hedgedPnlUsd": 0 }]`

## GET /v1/quote?side=put&strike=70&size=0.5&expiry=1796500000
What the pool would pay to take (buy) this option now, and the delta it adds. `strike` USD, `size` SOL, `expiry` unix secs.
```json
{
  "side": "put", "strike": 70, "size": 0.5, "expiry": 1796500000, "spot": 72.37, "iv": 0.62, "tYears": 0.009,
  "fairPremiumUsd": 0.41, "premiumUsd": 0.35, "capUsd": 0.525, "capped": false,
  "deltaPerUnit": -0.31, "poolDeltaChangeSol": -0.155, "hedgeChangeSol": 0.155,
  "accepted": true, "reasons": [], "quotedAt": 1796210000000
}
```
- `premiumUsd` = min(Aspire pricer bid premium, pool cap `max_premium_bps_of_notional` × notional). `accepted` false (with `reasons`) if the pool can't take it (open-notional cap, utilisation, spend window, paused, no IV).
- `poolDeltaChangeSol` = size × Δ for both sides. A put escrows WSOL the pool already holds (free vault → escrow), so only the long option changes its delta. (The pool's total delta in `/v1/risk` still counts each live put as size × (1 + Δput): escrow plus option.)

## POST /v1/rfq
Firm quote for a SOL option structure, honoured by Aspire's worker for 30 s. Sends no transaction.
```json
{ "structure": "butterfly", "type": "call", "strikes": [68, 72, 76], "expiry": 1796500000, "size": 0.5, "direction": "buy" }
```
| `structure` | strikes (ascending) | legs for `direction: "buy"` |
|---|---|---|
| `vanilla` | 1 | +1 K1 |
| `vertical` | 2 | call: +K1 −K2 (bull call); put: −K1 +K2 (bear put). Debit spread |
| `butterfly` | 3, equal wings | +K1 −2 K2 +K3 |
| `condor` | 4 | +K1 −K2 −K3 +K4 (one type) |
| `iron_condor` | 4 (`type` omitted) | +put K1 −put K2 −call K3 +call K4. A credit |

`direction: "sell"` flips every leg. Response (stored quote):
```json
{
  "id": "6f1c…", "status": "live", "quotedAt": 1796…, "expiresAt": 1796…, "acceptedAt": null,
  "request": { … }, "spot": 72.1, "tYears": 0.019,
  "legs": [{ "kind": "call", "strike": 68, "qty": 1, "side": "long", "iv": 0.66, "fairIv": 0.6, "premiumUsd": 2.31, "deltaPerUnit": 0.78 }, …],
  "netPremiumUsd": 0.42, "fairNetPremiumUsd": 0.30, "maxGainUsd": 1.58, "maxLossUsd": 0.42, "breakevens": [68.84, 75.16],
  "requesterDeltaSol": 0.01, "aspireDeltaChangeSol": -0.01,
  "hedge": { "perpSol": 0.01, "lots": 1, "notionalUsd": 0.72, "feeUsd": 0.0003, "capped": false, "mark": 72.1 },
  "execution": { "onchain": false, "network": null, "reason": "quote and risk only: …" }
}
```
- Pricing, per leg (Black, r = 0): the requester's long legs at **ask IV = fair + (fair − bid)**, short legs at the pricer's **bid IV**. `netPremiumUsd` > 0 means the requester pays; < 0 is a credit.
- `maxGainUsd` / `maxLossUsd` are requester P&L at expiry net of premium; `null` = unbounded.
- `hedge`: the Phoenix SOL-PERP position that offsets Aspire's side (0.01 SOL lots, 3.5 bps taker fee, $100 cap). Simulated, like the keeper.
- `execution.onchain` is true only for a `vanilla` the requester **sells** that the pool would take now (devnet). Aspire's options program lets the pool buy single puts and calls only, so other structures are quote and risk only.
- `422` if the pricer can't price a leg or the expiry has passed.

## GET /v1/rfq/:id
The stored quote; `status` is `live`, `expired` (after 30 s) or `accepted`.

## POST /v1/rfq/:id/accept
For a live quote with `execution.onchain: true`: marks it accepted and returns the devnet plan to create, `{ "quote": …, "next": { "network": "devnet", "plan": { "side": "buy", "strike": 70, "size": 0.1, "expiry": 1796… }, "note": "…" } }`. The requester signs the plan; the round auction sets the final on-chain premium. `409` for quote-only structures or an already accepted quote, `410` when expired, `404` unknown id.

## GET /v1/board
Standing quote board: ready-to-take "sell to the pool" quotes for single puts and calls at one expiry. Board for one-click trades, RFQ for anything custom. Query: `expiry` (unix secs; must be a listed expiry: the next three daily 08:00 UTC plus the next two Fridays; default = the listed expiry with the most takeable cells right now, see `/v1/board/best`) and `size` (SOL, rounded to 0.01 lots, 0.01 to 10, default 0.1). `400` otherwise.
```json
{
  "expiry": 1796976000, "spot": 67.96, "size": 0.1, "generatedAt": 1796320033977, "refreshAt": 1796320063977,
  "signer": "4Nd1m…",
  "puts": [{
    "type": "put", "strike": 66, "premiumUsd": 0.2776, "accepted": true, "reasons": [], "deltaSol": 0.0391,
    "quote": { "v": 1, "quoteId": "6f1c…", "asset": "SOL", "type": "put", "strike": 66, "expiry": 1796976000, "size": 0.1,
               "direction": "sell", "premiumUsd": 0.2776, "validUntil": 1796320153977, "signer": "4Nd1m…" },
    "signature": "5Kd3…"
  }],
  "calls": [{ "type": "call", "strike": 68, "premiumUsd": 0.36, "accepted": false, "reasons": ["…"], "deltaSol": -0.05 }]
}
```
- **Signed firm quotes.** Each cell the pool would take carries a quote signed by Aspire's dedicated quote key (Ed25519; never the keeper or a maker key): a fixed `premiumUsd` (exactly what the requester receives), valid until `validUntil` (120 s after signing by default; `QUOTE_TTL_SECS`, clamped 30 to 300). Anyone can take it at exactly that price before it expires, with no re-pricing. `premiumUsd` is the lower of the RFQ price and the pool's own premium.
- **Honest scope.** The signature proves the quote came from Aspire's worker. The worker honours it off-chain; **the on-chain options program does not enforce or check the signature yet.** It is not an on-chain order.
- **Signed sizes.** Quotes are signed only for sizes 0.1, 0.25, 0.5 and 1 SOL. Any other size returns indicative prices with no signature and a `notice`.
- The board is re-signed every 30 s per (expiry, size) and shared by all viewers. An older quote stays takeable until its own `validUntil`, even after the board shows newer ones. Signed quotes live in their own bounded store (not the RFQ book), with a quota per (expiry, size) board sized for one signed rebuild per 30 s over the whole TTL (ceil(TTL / 30 s) x 10 cells, plus headroom). Only expired quotes are ever purged: **a live quote is never evicted**, so every quote on a board stays takeable until its `validUntil`. Signing is limited to one rebuild per (expiry, size) per 30 s, independent of caching, and indicative boards are cached separately from signed ones. If a board's quota or the store is full of live quotes, the board is served with unsigned prices and `notice` and the cell `reasons` say why.
- Refused cells (`accepted: false`) and cells that cannot be priced (`premiumUsd: null`, for example "need ≥2 venues") have no quote and no signature, and keep their reasons. Very far out-of-the-money cells at small sizes are refused by the RFQ one-sided-quote check.
- Five strikes on the $2 grid below spot (puts) and five above (calls); $1 grid under $40.

### Signed message format
The signature is Ed25519 over the UTF-8 bytes of this string, base58-encoded. Every number is an integer, so two different quotes can never produce the same bytes:
```
aspire-quote:v1|{quoteId}|SOL|{type}|{strikeCents}|{expiry}|{sizeLots}|sell|{premiumMicroUsd}|{validUntil}
```
`quoteId`: a UUID (8-4-4-4-12 hex). `strikeCents`: strike in USD x 100. `expiry`: unix seconds. `sizeLots`: size in SOL x 100 (0.01-SOL lots). `premiumMicroUsd`: `premiumUsd` x 1,000,000. `validUntil`: unix ms. The quote JSON carries the human values (`strike`, `size`, `premiumUsd`), which must round-trip exactly to those integers; a quote with any non-canonical field (wrong `v`/`asset`/`direction`, a `quoteId` that is not a UUID, a size below a lot, a premium below a micro-USD, an unsafe integer) never verifies. Example: a put at $66, 0.1 SOL, receiving $0.2776 is `aspire-quote:v1|<uuid>|SOL|put|6600|1796976000|10|sell|277600|1796320153977`. The signer key is `quote.signer` (base58, same as a Solana address) and must equal `GET /v1/board/signer`. The one shared implementation is `packages/shared/src/quote.ts`; verify with `@aspire/sdk`'s `verifyQuote`, or tweetnacl: `nacl.sign.detached.verify(msg, bs58.decode(signature), bs58.decode(signer))`.

## GET /v1/board/signer
`{ "publicKey": "…", "scheme": "ed25519", "message": "<format above>", "quoteTtlSecs": 120 }`. The key is `QUOTE_SIGNER_KEY` (32-byte seed, base58 or JSON byte array) if set; otherwise an ephemeral key generated at startup (quotes from before a restart then stop verifying).

## GET /v1/board/best
`?size=` → `{ "expiry", "accepted", "total", "fallback", "size", "byExpiry": [{ "expiry", "accepted", "total" }] }`: the listed expiry with the most cells the pool would take right now (ties go to the first Friday at least 2.5 days out). Pricing only: nothing is signed or stored. `fallback: true` means nothing priced and the Friday rule was used. `GET /v1/board` without `expiry` uses this.

## POST /v1/board/take
Body `{ "quote": { … }, "signature": "…", "taker": "<base58 wallet>" }`: the quote and signature exactly as the board returned them, plus the wallet that will create the plan (a 32-byte base58 public key; `400` otherwise). The worker:
1. verifies the quote is canonical and the signature is ours (`401` otherwise);
2. looks the quote up in its store (`404` if it never issued it or already evicted it) and requires every submitted field to equal the stored one (`401`); from here on **only the stored quote is used**;
3. checks `validUntil` (`410` if expired) and that it was not taken yet (`409`: single use, first taker wins, like a resting order);
4. re-checks **only the pool's capacity** (caps can change after signing): `409` with the pool's reasons if it cannot take it now. A refusal does not consume the quote. **It never re-prices.**

It then records `taker` with the quote and returns `{ quote, signature, taker, takenAt, next }`. `next.plan` is `{ owner, side, strike, size, expiry, premiumUsd, minPremiumBpsPerDay }`, for that wallet. `premiumUsd` is the signed price. The on-chain plan can only express a minimum premium as whole basis points of notional per day (u16), so `minPremiumBpsPerDay` is the signed price converted and **rounded down** (minimum 1); `next.priceNote` states the exact conversion. The exact signed price is honoured off-chain by the worker, and the on-chain round auction sets the actual premium. Rate limits (`429` with `Retry-After`): 10 attempts a minute per client IP and 30 in total. The worker believes `X-Client-IP` only on requests that carry the worker shared secret (the app's proxy); any other caller shares one bucket. `400` for a malformed body. Signs nothing.
**Remaining risk:** a quote is a shared resting order, so anyone who sees the board can take it first; the `taker` field is not proven by a wallet signature, so someone can take a quote naming a wallet that is not theirs (a challenge signed by the taker wallet is the next step, not built yet).

## GET /v1/summary
Plain-English risk summary built from the numbers above (deterministic template; no LLM sets anything). `{ "text": "…", "at": 1796… }`

## Errors
`400 { "error": "…" }` on bad params (GET query or POST body); `503 { "error": "…" }` if the chain/Phoenix read failed.
