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
  "deltaPerUnit": -0.31, "poolDeltaChangeSol": 0.345, "hedgeChangeSol": -0.345,
  "accepted": true, "reasons": [], "quotedAt": 1796210000000
}
```
- `premiumUsd` = min(Aspire pricer bid premium, pool cap `max_premium_bps_of_notional` × notional). `accepted` false (with `reasons`) if the pool can't take it (open-notional cap, utilisation, spend window, paused, no IV).
- `poolDeltaChangeSol`: put → size × (1 + Δput) (escrowed WSOL + long put); call → size × Δcall.

## GET /v1/summary
Plain-English risk summary built from the numbers above (deterministic template; no LLM sets anything). `{ "text": "…", "at": 1796… }`

## Errors
`400 { "error": "…" }` on bad params; `503 { "error": "…" }` if the chain/Phoenix read failed.
