# Aspire

**Options RFQ and self-hedging infrastructure for Solana apps and agents. Ask for a quote on a vanilla, spread, butterfly or condor. Aspire's pool takes the other side and hedges its delta with SOL-PERP priced on Phoenix.**

Built for the Solana **Perps and Prediction Markets** hackathon (Dec 2026). Options had no counterparty on Solana because nobody could hedge them. Aspire is that counterparty, with the hedge built in, behind one API, an SDK and an MCP server.

> **Network split, stated plainly.**
> - Options live on **Solana devnet**.
> - The hedge is sized from the real devnet pool. Its fills are **SIMULATED at Phoenix mainnet live prices**: the live mark, Phoenix's 3.5 bps taker fee and Phoenix's real hourly funding.
> - **Aspire sends no mainnet transactions.** Phoenix runs only on mainnet and is gated, and we won't put real money behind an unaudited devnet pool.
> - Every API response and UI panel carries `mode: "simulated"`.

**Disclosure.** Aspire's on-chain options program was built before the hackathon (tag [`pre-perps-hackathon`](https://github.com/Shawnchee/aspire/compare/main...phoenix-hedge)). Everything since is hackathon work: `git diff pre-perps-hackathon..HEAD`. See [What's new](#whats-new-during-the-hackathon).

## Submission

**Deadline:** Tue 8 Dec 2026, 4:00 pm ET (21:00 UTC). Track: Solana Perps and Prediction Markets.

| Item | Where |
|---|---|
| One-liner | Delta-hedged options infrastructure for Solana (v1: SOL). Apps and agents take a board price or ask for a custom quote by RFQ. A market-maker pool takes the other side and hedges with SOL-PERP at Phoenix prices. |
| Demo video (≤ 3 min) | _link_ · script: [`DEMO.md`](docs/perps-hackathon/DEMO.md) |
| Live app | https://aspire-options.vercel.app (landing → `/infra` → `/trade` → `/rfq` → `/hedge`) |
| Live API | https://aspire-worker.onrender.com (devnet; free tier, first call can take ~50 s) |
| Repo | this repo, branch `phoenix-hedge` |
| Hackathon work only | [diff from `pre-perps-hackathon`](https://github.com/Shawnchee/aspire/compare/main...phoenix-hedge) · [What's new](docs/perps-hackathon/WHATS_NEW.md) |
| Proof | 3 pool-taken devnet rounds ([Real run](#real-run)) · live hedge ledger at `/hedge` · [backtest](docs/perps-hackathon/BACKTEST.md) |
| Integrate | [API quickstart](docs/perps-hackathon/API.md) (REST, no install) · SDK `packages/sdk` and MCP `packages/mcp` from this repo (not on npm) · agent prompt on `/infra` |
| Limits | [Honest limits](#honest-limits) |

**What's in v1**
- **Pricing:** the median implied volatility from Deribit, OKX, Bybit and Binance (at least two venues must agree), turned into a price with Black-Scholes.
- **Board:** signed liquidity for single SOL puts and calls: one price per SOL and about $20 to fill per strike, open to many sellers at any size from 0.05 to 1 SOL (Ed25519, valid 2 min, honoured off-chain by the worker, not the program). Sell reserves your size and opens the devnet plan from your wallet.
- **RFQ:** firm 30 s quotes for a vanilla, vertical spread, butterfly, condor or iron condor.
- **Market-maker pool:** takes the other side on devnet. The keeper delta-hedges it every 5 s with SOL-PERP, simulated at Phoenix mainnet prices.
- **Integration:** the same functions through the API, the SDK and the MCP server.

**Next:** more assets on Solana (BTC, ETH), multi-leg settlement on-chain, outside liquidity providers.

## What it does

1. **Users sell options to the pool.** Aspire's options pool buys puts and calls from users (`pool_take_round`), so it is long options.
2. **The risk engine measures the pool's SOL exposure** every 5 s:
   `delta = free WSOL + Σ live puts × size × (1 + Δput) + Σ live calls × size × Δcall + WSOL owed from exercised calls`
   It uses Black deltas with implied vol from Aspire's venue consensus (Deribit, OKX, Bybit, Binance; at least two must have usable quotes for the expiry).
3. **The hedge keeper holds the opposite SOL-PERP position**, sized in Phoenix lots (0.01 SOL). It rebalances only when the gap is more than 0.05 SOL. A hard $100 notional cap is set in code. It halts when the Phoenix price or the devnet snapshot is stale, or the risk inputs are incomplete. A kill switch flattens the position.
4. **The ledger records every fill and funding accrual.** It reports P&L by component: pool price P&L (unhedged), hedge price P&L, funding and fees, plus hedged vs unhedged totals. When hedging loses, it says so.
5. **Infrastructure for other apps and agents:**
   - **Quote API**: what the pool would pay for an option, checked against the same caps the program enforces, plus `POST /v1/rfq` for structures.
   - **TypeScript SDK**: `@aspire/sdk`.
   - **MCP server**: `@aspire/mcp`, with the tools `get_quote`, `request_rfq`, `pool_risk`, `hedge_status` and `risk_summary`.
6. **`/hedge` page**: live pool delta, hedge, net delta, both P&L curves, fills, the option book and a quote widget.
7. **`/rfq` page**: build a structure, get a firm quote, see the payoff chart, Aspire's side and the equivalent API call.

**No LLM sizes or prices anything.** The risk summary comes from a fixed template over the numbers, and the MCP tools only read.

### Why the economics work (and when they don't)

The pool is long options, so it is long gamma. Hedging delta turns it into a pure volatility buyer:
- It **gains** when SOL's realised volatility beats the implied volatility it paid.
- It **loses** theta, perp fees and funding when SOL is quiet.

The dashboard shows each component separately rather than one blended number.

## RFQ: quote any structure

Ask for a structure. Aspire prices every leg, works out its own delta and the Phoenix perp that would hedge it, and returns one quote.

| Structure | Strikes | Legs (direction `buy`) |
|---|---|---|
| `vanilla` | 1 | +1 K1 |
| `vertical` | 2 | call: +K1 −K2. Put: −K1 +K2 |
| `butterfly` | 3, equal wings | +K1 −2 K2 +K3 |
| `condor` | 4 | +K1 −K2 −K3 +K4 |
| `iron_condor` | 4 | +put K1 −put K2 −call K3 +call K4 (a credit) |

A quote returns:
- per-leg IV and premium (requester's long legs at ask IV, short legs at bid IV);
- net premium, max gain, max loss and breakevens;
- Aspire's delta change and the simulated Phoenix hedge (lots, notional, fee);
- `execution`: whether it can settle on-chain, and why not if it can't;
- `expiresAt`: the quote is firm for 30 s.

**What is real and what is not:**
- **Only a vanilla the requester sells executes on-chain (devnet).** Aspire's options program lets the pool buy single puts and calls. Every other structure is **quote and risk only**.
- **"Firm" is honoured by Aspire's worker. The program does not enforce it.**
- The hedge in the quote is simulated, as above.

Example, read from the running worker on 2 Dec 2026 (16:27 UTC), a long butterfly 70/72/74 calls, 0.5 SOL, expiry Fri 11 Dec 08:00 UTC, spot $72.10:

| Field | Value |
|---|---|
| Net premium (requester pays) | $0.2349 (fair value $0.1448) |
| Max gain / max loss | $0.77 / $0.23 |
| Breakevens | $70.47 and $73.53 |
| Aspire delta change | +0.00044 SOL |
| Phoenix hedge | 0 lots: the delta is far below one 0.01 SOL lot |
| `execution.onchain` | `false`: quote and risk only |

A one-structure quote is too small to move a hedge. The hedge only changes when the pool's total delta crosses the 0.05 SOL band.

```ts
import { AspireClient } from "@aspire/sdk";
const aspire = new AspireClient({ baseUrl: "http://127.0.0.1:8787" });
const q = await aspire.rfq({ structure: "butterfly", type: "call", strikes: [70, 72, 74], expiry, size: 0.5 });
console.log(q.netPremiumUsd, q.maxLossUsd, q.breakevens, q.hedge.lots, q.execution.onchain);
```

MCP: the `request_rfq` tool takes the same fields. Ask Claude "quote me a 70/72/74 call butterfly for Friday" and it calls it. Contract: [`docs/perps-hackathon/API.md`](docs/perps-hackathon/API.md).

## Real run

### Live run (read from the local worker, 3 Dec 2026, 07:00 UTC)

The worker runs against the real devnet pool and Phoenix's live SOL market. Values below came from `/v1/hedge/status`, `/v1/risk` and `/v1/hedge/fills`. The keeper started on 2 Dec at 13:40 UTC.

| What | Value |
|---|---|
| Pool delta (devnet) | +0.2476 SOL (≈ $16.78): free WSOL after 0.10 SOL went into escrow for the rounds below |
| Hedge position | **−0.25 SOL** (25 lots) SOL-PERP |
| Simulated fills (3) | 2 Dec: sell 0.35 at $72.41 · 3 Dec 06:50:52: buy 0.05 at $67.77 · 06:51:02: buy 0.05 at $67.83 (after the pool's WSOL went into round escrow) |
| Fees | $0.0112 total (3.5 bps taker) |
| Phoenix mark / funding | $67.78 · about 0% a year at this reading |
| Net delta | −0.0024 SOL |
| Unhedged P&L | **−$1.61** (SOL fell from about $72.4 to $67.8) |
| Hedge: price / funding / fees | +$1.62 / +$0.0017 / −$0.0112 |
| **Hedged P&L** | **+$0.0012** |
| Premiums paid by the pool | $0.0324 (3 rounds, shown separately) |
| Halted / kill switch | no / off |
| Devnet rounds taken by the pool | **3** (below) |

**Devnet rounds taken by the pool (3 Dec 2026).** Each round: a plan owner offers a 10-minute SOL put, the rules desk opens a 30 s auction with premiums from the pricer, and the pool buys it with `pool_take_round`. The pool escrows its own WSOL as the deliverable and pays the premium in USDC; 10% goes to the fee recipient. Premiums below come from the transactions' token balance changes.

| Time (UTC) | Put | Size | Premium paid by pool | Take tx |
|---|---|---|---|---|
| 06:20:45 | $67.30, expiry 06:30 | 0.10 SOL | $0.008556 | [`5LiEFPCY…`](https://explorer.solana.com/tx/5LiEFPCY88BixKX6iaNac79RP9LD2Swtw2ZQLHLKaTfR8tB4C2Wsy7ygFqtv6TQ3oLwJDKGhiE9HzXHK7BwSQxDe?cluster=devnet) |
| 06:50:50 | $68.30, expiry 07:00 | 0.05 SOL | $0.015963 | [`3h7QXMTY…`](https://explorer.solana.com/tx/3h7QXMTYrf1bC4ctGUjN7hewMpMSyCV8Y9QrCziREBZxDoHkcNX9spQmiXBLLthryoW2njUorBfWS4T8MNAzKAGZ?cluster=devnet) |
| 06:51:01 | $68.30, expiry 07:00 | 0.05 SOL | $0.016407 | [`sojKkDKb…`](https://explorer.solana.com/tx/sojKkDKbJCih4hNhchTLPnENDaCax7KLVi7GKC77fzem6jGVbxdppjScQ5b5afyP9UrsRyJhS7ZVspaBDyfFayY?cluster=devnet) |

These rounds are **not settled**: settlement samples Pyth Hermes, which our key cannot read (see limits). Without samples the epoch fails after its grace period and the keeper unwinds the round, which returns the pool's WSOL; the plan owner keeps the premium ([round 1 unwind](https://explorer.solana.com/tx/3hA61RsyeAVy8QvBtxZ3j5Po68uCiSe5SJjAve5BVHdMuSTLMiHJXmqUZZL1Jbg9qqeZ3V8KG6DtxeJ6BULw5QYh?cluster=devnet)).

### Backtest: hedged vs unhedged (Phoenix SOL history, 96 days)

`pnpm --filter @aspire/worker exec tsx src/backtest/sweep.ts` replays Phoenix's real SOL hourly candles (28 Aug to 1 Dec 2026) over a grid of 18 hedge configurations. Each day at 08:00 UTC the pool buys a 1-day put and call, 2% out of the money, 1 SOL each. Premiums use an IV proxy: trailing 7-day realised vol × a multiplier (0.9, 1.0 or 1.1), because there is no historical implied vol. The hedge rebalances hourly in 0.01 SOL lots, pays the 3.5 bps fee, and books Phoenix funding for all 2,304 backtest hours. Fills are simulated (`mode: "simulated"`).

| Config | Unhedged | Hedged | Hedging net | Fees | Variance reduction |
|---|---|---|---|---|---|
| **Default**: IV 1.1×, band 0.05, ratio 1 | −$39.61 | −$44.64 | −$5.02 | −$7.34 | 69% |
| IV 1.0×, band 0.05, ratio 1 | −$20.17 | −$25.68 | −$5.51 | −$7.55 | 71% |
| IV 0.9×, band 0.05, ratio 1 | −$1.52 | −$7.14 | −$5.62 | −$7.74 | 73% |
| IV 1.1×, band 0.05, ratio 0.5 (half hedge) | −$39.61 | −$41.67 | −$2.06 | −$3.17 | 51% |
| Best variance reduction per $: IV 0.9×, band 0.2, ratio 0.5 (fragile, see report) | −$1.52 | −$1.79 | −$0.27 | −$1.90 | 44% |

**Hedging lost money in 16 of the 18 configurations, mostly through fees, while cutting daily P&L variance by 38% to 73%.** In the default row it cost $5.02 on top of a $39.61 loss; the unhedged loss comes from paying 67% IV against 57% realised, and the IV multiplier moves the result by about $38, far more than any hedge setting. The two configurations that made money did so on hedge price luck, not an edge. That is the long-gamma trade-off described above, and the sweep shows it rather than hiding it. Full report with every row, a chart and the limits: [`docs/perps-hackathon/BACKTEST.md`](docs/perps-hackathon/BACKTEST.md). Raw data: [`backtest-sweep.json`](docs/perps-hackathon/backtest-sweep.json).

## Architecture

```
User sells a put/call round to the Aspire pool (devnet)
        │ pool_take_round: pool pays the premium and is now LONG the option
        ▼
Risk engine (worker/src/risk, every 5 s): pool delta from vaults + live legs + receivables
        │ target = −delta × hedge ratio, capped at $100 notional
        ▼
Hedge keeper (worker/src/hedge): band rebalance in 0.01 SOL lots
        │ simulated fill at the Phoenix mainnet mark + 3.5 bps fee; funding accrues hourly at Phoenix's live rate
        ▼
Ledger (worker/data + Supabase migration) → /v1 API → /hedge page · @aspire/sdk · @aspire/mcp
```

| Piece | Path |
|---|---|
| Risk engine (pool delta, hedge target) | `worker/src/risk/` |
| Phoenix client (read-only, `@ellipsis-labs/rise`) | `worker/src/phoenix/client.ts` |
| Simulated broker, keeper, ledger | `worker/src/hedge/` |
| Quote and summary | `worker/src/aspire/` |
| RFQ (structures, pricing, hedge) | `worker/src/rfq/` |
| `/rfq` page | `app/app/rfq/` |
| Public API (`/v1`) | `worker/src/http/aspire.ts` · contract in [`docs/perps-hackathon/API.md`](docs/perps-hackathon/API.md) |
| SDK | `packages/sdk/` |
| MCP server | `packages/mcp/` |
| `/hedge` page and proxy | `app/app/hedge/`, `app/components/hedge/`, `app/app/api/aspire/` |
| Hedge ledger tables | `supabase/migrations/20261202120000_aspire_hedge.sql` |
| Options program and pool (pre-hackathon) | `programs/bide/`, the rest of `worker/`, `app/` · see [`ARCHITECTURE.md`](ARCHITECTURE.md) |

## Run it

```bash
pnpm install
cp .env.example .env            # devnet RPC, program id; keys in keys/ (see WALLETS.md)
pnpm --filter @aspire/worker dev  # worker + hedge keeper + /v1 API on :8787 (PORT=8799 to change)
cd app && WORKER_URL=http://localhost:8787 npx next dev --webpack -p 3100   # open /rfq and /hedge
```

Read-only check from the command line:

```bash
pnpm --filter @aspire/worker exec tsx src/risk/live.ts   # devnet pool delta + Phoenix market + hedge target
curl localhost:8787/v1/hedge/status
curl -X POST localhost:8787/v1/rfq -H 'content-type: application/json' \
  -d '{"structure":"butterfly","type":"call","strikes":[70,72,74],"expiry":<unix secs, a Friday 08:00 UTC>,"size":0.5}'
curl "localhost:8787/v1/quote?side=put&strike=68&size=0.2&expiry=<unix secs, a listed Friday 08:00 UTC>"
```

SDK:

```ts
import { AspireClient } from "@aspire/sdk";
const aspire = new AspireClient({ baseUrl: "http://127.0.0.1:8787" });
const q = await aspire.quote({ side: "put", strike: 68, size: 0.2, expiry: 1796630400 });
console.log(q.accepted, q.premiumUsd, q.poolDeltaChangeSol);
```

MCP (Claude Code): `claude mcp add aspire -e ASPIRE_API_URL=http://127.0.0.1:8787 -- pnpm --silent --dir "$PWD" --filter @aspire/mcp start`

Hedge config (env): `HEDGE_BAND_SOL` (0.05), `HEDGE_RATIO` (1), `HEDGE_MAX_NOTIONAL_USD` (capped at 100), `HEDGE_KILL_SWITCH=1` or the file `worker/data/KILL`, `HEDGE_ENABLED=0`.

Tests: `pnpm --filter @aspire/worker test` · `pnpm --filter @aspire/sdk test` · `pnpm --filter @aspire/mcp test`

## What's new during the hackathon

See [`docs/perps-hackathon/WHATS_NEW.md`](docs/perps-hackathon/WHATS_NEW.md) and the [diff from the baseline tag](https://github.com/Shawnchee/aspire/compare/main...phoenix-hedge).

## Honest limits

- **RFQ execution is narrow.** Only a vanilla the requester sells can execute on-chain (devnet). Spreads, butterflies and condors are quote and risk only until the program supports multi-leg settlement.
- **"Firm" is not enforced on-chain.** The worker honours a quote for 30 s. The program does not know about it, and the round auction sets the final premium.
- **Hedging lost money in the backtest** (see above). It reduces variance, not cost.
- **Only 3 pool-taken devnet rounds, none settled.** They prove open → auction → pool take on-chain; settlement waits on Pyth Hermes.
- **Devnet price-age limit is 70 minutes.** The devnet Pyth push feed updates about hourly, always just outside the 1-minute round windows, so with a 300 s limit no round could ever open. On 3 Dec we raised the asset's `max_spot_age_secs` to 4,200 s with the admin `update_asset` instruction ([tx](https://explorer.solana.com/tx/4BBdeSi9EgWYuCpCZRci5B2WmyLDkS5qQg2jg9egJnLrtZvUcVk3ZMje4WK7m3EpozysbPbCpk4sLbabYZqjqyM2?cluster=devnet)). Devnet rounds can therefore open against a SOL price up to 70 minutes old. Mainnet would use 30 s.
- **Simulated hedge.** No Phoenix transactions, so fills assume the mark price with no slippage. That is reasonable at about $25–100 against Phoenix's SOL book, but it is still an assumption. Going live means registering a Phoenix account and swapping the simulated broker for Rise SDK order instructions; the keeper, caps and ledger stay the same.
- **Pool P&L is a delta approximation:** Σ pool delta × Δprice per 5 s tick. It ignores gamma within a tick and premium decay. Premiums paid are shown separately.
- **Settlement depends on Pyth Hermes.** A quick epoch settles on the median of 10 signed Pyth updates taken 10 s apart, which only Hermes serves. Since 26 Aug 2026 Hermes needs an API key, and crypto feeds are not on the free plan (our key gets `403 Not entitled`). The hourly devnet push feed cannot fill 10-second buckets, so rounds open and get taken but do not settle in this build. Opening and taking use the on-chain push feed and work.
- **Devnet, unaudited, test tokens.** The pool is small (about 43 USDC + 0.35 SOL), with on-chain caps of 40 USDC open notional and 2 USDC premium per day.
- **The keeper runs an off-chain Phoenix account.** On-chain ownership (a program-owned hedge account) is post-hackathon work.

## Thanks

Thanks to Helius for the RPC we use.
