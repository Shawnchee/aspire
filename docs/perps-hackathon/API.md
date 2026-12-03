# Aspire public API (worker, v1)

Base URL: the worker (`http://127.0.0.1:8787` locally, `WORKER_URL` in the app). All routes are public `GET`, read-only, JSON, CORS `*`. No secret.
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
Standing quote board: indicative "sell to the pool" prices for single puts and calls at one expiry. Board for one-click trades, RFQ for anything custom. Query: `expiry` (unix secs; must be a listed expiry: the next three daily 08:00 UTC plus the next two Fridays; default the first Friday at least 2.5 days out) and `size` (SOL, rounded to 0.01 lots, 0.01 to 10, default 0.1). `400` otherwise.
```json
{
  "expiry": 1796803200, "spot": 72.3, "size": 0.1, "generatedAt": 1796000000000, "validUntil": 1796000010000,
  "puts":  [{ "type": "put",  "strike": 72, "premiumUsd": 0.1481, "accepted": true,  "reasons": [], "deltaSol": 0.046 }],
  "calls": [{ "type": "call", "strike": 74, "premiumUsd": 0.0937, "accepted": false, "reasons": ["…"], "deltaSol": -0.037 }]
}
```
- Five strikes on the $2 grid below spot (puts) and five above (calls); $1 grid under $40. `premiumUsd` is what the requester receives.
- The board is priced through the same code as `POST /v1/rfq`, cached about 10 s per (expiry, size) with a bounded cache, and shared by all viewers. It **stores no quotes** and never touches the RFQ book, so prices are indicative until taken.
- `accepted: true` means the pool would take it now (devnet). A refused cell keeps its price and the pool's `reasons`. A cell that cannot be priced has `premiumUsd: null` and the reason (for example "need ≥2 venues"); it does not fail the board. Very far out-of-the-money cells at small sizes are refused by the RFQ one-sided-quote check.

## POST /v1/board/take
Take one board cell. Body `{ "expiry": 1796803200, "size": 0.1, "type": "put", "strike": 72 }` (same expiry and size rules as the board). The worker re-prices that cell through the RFQ path, stores a **fresh firm quote for the taker** (30 s, like `POST /v1/rfq`) and accepts it at once, returning the same body as `POST /v1/rfq/:id/accept` (`quote` plus the devnet `next.plan`). The price can differ slightly from the board's. `409` (with the pool's reason) if the pool would not take it now, `422` if it cannot be priced, `400` on bad input.
These are standing firm quotes held by the worker. They are not cryptographically pre-signed and nothing is enforced on-chain.

## GET /v1/summary
Plain-English risk summary built from the numbers above (deterministic template; no LLM sets anything). `{ "text": "…", "at": 1796… }`

## Errors
`400 { "error": "…" }` on bad params (GET query or POST body); `503 { "error": "…" }` if the chain/Phoenix read failed.
