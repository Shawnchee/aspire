# What's new since `pre-perps-hackathon`

Running list for the README. Everything here was built during the hackathon (from 2 Dec 2026). Diff: `git diff pre-perps-hackathon..HEAD`.

| Date | Piece | Where | Status |
|---|---|---|---|
| 2 Dec | Risk engine: pool net delta (in SOL) from free WSOL, live pool puts/calls (Black delta with the escrow), and receivables of exercised rounds; hedge target with ratio, scale and a hard notional cap | `worker/src/risk/` | Done, 11 unit tests. Live devnet read: delta 0.3476 SOL (all free WSOL, no live rounds) |
| 2 Dec | Read-only Phoenix client (`@ellipsis-labs/rise`): market info, mark/oracle price and funding, trader account and positions, access status | `worker/src/phoenix/client.ts` | Done, read-only. Mainnet |
| 2 Dec | Live check script: devnet pool delta + Phoenix market + hedge account | `worker/src/risk/live.ts` | Done, sends nothing |
