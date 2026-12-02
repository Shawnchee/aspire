# What's new since `pre-perps-hackathon`

Running list for the README. Everything here was built during the hackathon (from 2 Dec 2026). Diff: `git diff pre-perps-hackathon..HEAD`.

| Date | Piece | Where | Status |
|---|---|---|---|
| 2 Dec | Risk engine: pool net delta (in SOL) from free WSOL, live pool puts/calls (Black delta with the escrow), and receivables of exercised rounds; hedge target with ratio, scale and a hard notional cap | `worker/src/risk/` | Done, 11 unit tests. Live devnet read: delta 0.3476 SOL (all free WSOL, no live rounds) |
| 2 Dec | Read-only Phoenix client (`@ellipsis-labs/rise`): market info, mark/oracle price and funding, trader account and positions, access status | `worker/src/phoenix/client.ts` | Done, read-only. Mainnet |
| 2 Dec | Live check script: devnet pool delta + Phoenix market + hedge account | `worker/src/risk/live.ts` | Done, sends nothing |
| 2 Dec | Hedge keeper: band rebalance in Phoenix lots, hedge ratio, hard $100 cap, halts on stale Phoenix/devnet data or incomplete risk, kill switch | `worker/src/hedge/keeper.ts` | Done, tests |
| 2 Dec | Simulated Phoenix broker: fills at live mainnet mark + 3.5 bps taker fee, funding accrued at Phoenix's live hourly rate; realised/unrealised P&L | `worker/src/hedge/sim-broker.ts` | Done, tests |
| 2 Dec | Hedge ledger (fills, history, cumulative P&L vs unhedged), file-backed; Supabase tables | `worker/src/hedge/ledger.ts`, `supabase/migrations/20261202120000_aspire_hedge.sql` | Done (Supabase project offline, file store live) |
| 2 Dec | Public API `/v1`: risk, hedge status/fills/history, quote (mirrors `pool_take_round` caps), plain-English summary | `worker/src/http/aspire.ts`, `worker/src/aspire/` | Done, tests, live |
| 2 Dec | `@aspire/sdk` (client + `takeRound` tx builder) | `packages/sdk/` | Done, tests |
| 2 Dec | `@aspire/mcp` (get_quote, pool_risk, hedge_status, risk_summary) | `packages/mcp/` | Done, tests |
| 2 Dec | `/hedge` page + `/api/aspire` proxy | `app/app/hedge/`, `app/components/hedge/`, `app/app/api/aspire/` | Done (tsc + lint) |
| 2 Dec | RFQ for option structures (vanilla, vertical, butterfly, condor, iron condor): firm 30 s quotes with per-leg ask/bid IV pricing, net premium, max gain/loss, breakevens, delta and the Phoenix perp hedge; accept flow for the on-chain path | `worker/src/rfq/`, `POST /v1/rfq` | Done, tests. Only a vanilla the requester sells executes on-chain (devnet); the rest is quote and risk only |
| 2 Dec | RFQ in `@aspire/sdk` (`rfq`, `getRfq`, `acceptRfq`) and `@aspire/mcp` (`request_rfq`) | `packages/` | Done, tests |
| 2 Dec | Rules desk replaces the LLM desk for opening rounds (no LLM in sizing or pricing) | `worker/src/desk/rules.ts` | Done, tests |
| 2 Dec | Keeper skips desk runs and `open_round` while the Pyth push feed is too old to last through a pool take | `worker/src/keeper/index.ts` | Done |
| 2 Dec | Pricer spot fallback: Phoenix oracle, then on-chain Pyth push feed, when Hermes refuses | `worker/src/index.ts`, `worker/src/pyth/push-feed.ts` | Done |
