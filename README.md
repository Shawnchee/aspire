# Aspire

**Options don't exist on Solana because nobody can hedge them. Aspire takes the other side of options, hedges every one with a SOL perp priced on Phoenix, and lets any app or agent get a quote with one call.**

Built for the Solana **Perps and Prediction Markets** hackathon (Dec 2026) as Aspire's own options infrastructure. The on-chain options program underneath was built before the hackathon (disclosed per the rules). Judges: everything since tag [`pre-perps-hackathon`](https://github.com/Shawnchee/aspire/compare/main...phoenix-hedge) is hackathon work. The full list is in [What's new](#whats-new-during-the-hackathon).

> **Network split, stated plainly.** Options live on **Solana devnet** (Aspire's options program). The hedge is sized from that real devnet pool, but its fills are **simulated at Phoenix mainnet live prices**: the live mark price, Phoenix's 3.5 bps taker fee, and Phoenix's real hourly funding. **Aspire sends no mainnet transactions.** Phoenix only runs on mainnet and is gated, and we chose not to put real money behind an unaudited devnet pool. Every API response and UI panel carries `mode: "simulated"`.

## What it does

1. **Users sell options to the pool.** Aspire's options pool buys puts and calls from users (`pool_take_round`), so it is long options.
2. **The risk engine measures the pool's SOL exposure** every 5 s:
   `delta = free WSOL + Σ live puts × size × (1 + Δput) + Σ live calls × size × Δcall + WSOL owed from exercised calls`
   It uses Black deltas with implied vol from Aspire's 4-venue consensus (Deribit, OKX, Bybit, Binance).
3. **The hedge keeper holds the opposite SOL-PERP position**, sized in Phoenix lots (0.01 SOL). It rebalances only when the gap is more than 0.05 SOL. A hard $100 notional cap is set in code. It halts when the Phoenix price or the devnet snapshot is stale, or the risk inputs are incomplete. A kill switch flattens the position.
4. **The ledger records every fill and funding accrual.** It reports P&L by component: pool price P&L (unhedged), hedge price P&L, funding and fees, plus hedged vs unhedged totals. When hedging loses, it says so.
5. **Infrastructure for other apps and agents:**
   - **Quote API**: what the pool would pay for an option, checked against the same caps the program enforces.
   - **TypeScript SDK**: `@aspire/sdk`.
   - **MCP server**: `@aspire/mcp`, with the tools `get_quote`, `pool_risk`, `hedge_status` and `risk_summary`.
6. **`/hedge` page**: live pool delta, hedge, net delta, both P&L curves, fills, the option book and a quote widget.

**No LLM sizes or prices anything.** The risk summary comes from a fixed template over the numbers, and the MCP tools only read.

### Why the economics work (and when they don't)

The pool is long options, so it is long gamma. Hedging delta turns it into a pure volatility buyer:
- It **gains** when SOL's realised volatility beats the implied volatility it paid.
- It **loses** theta, perp fees and funding when SOL is quiet.

The dashboard shows each component separately rather than one blended number.

## Real run

### Live run (2 Dec 2026)

The worker ran against the real devnet pool and Phoenix's live SOL market:

| What | Value |
|---|---|
| Pool delta (devnet) | +0.3476 SOL (≈ $25.17), all free WSOL, no live options |
| Hedge target | −0.3476 SOL → **35 lots** of 0.01 SOL |
| Simulated fill | sell 0.35 SOL-PERP at **$72.41** (Phoenix mark), fee $0.0089 |
| Net delta after | −0.0024 SOL |
| Phoenix funding | +11.0 % a year, so a short hedge is paid |

**Not done yet: devnet rounds taken by the pool.** Opening and taking a round needs the devnet Pyth push feed to be under 300 s old. On 2 Dec it was 16 minutes stale, and our Hermes key is not entitled to the SOL feed, so we couldn't refresh it ourselves. Plan [`8iTH1vjt…`](https://explorer.solana.com/address/8iTH1vjtBehJfxGZQs4UZhcWeFouFo3a7ipnxBwVCs9x?cluster=devnet) is live and waiting. This table will gain round rows with tx links once the feed is fresh again.

### Backtest: hedged vs unhedged (Phoenix SOL history, 96 days)

`pnpm --filter @aspire/worker exec tsx src/backtest/run.ts` replays Phoenix's real SOL hourly candles (28 Aug to 1 Dec 2026). Each day at 08:00 UTC the pool buys a 1-day put and call, 2% out of the money, 1 SOL each. Premiums use an IV proxy: trailing 7-day realised vol × 1.1, because there is no historical implied vol. The hedge rebalances hourly in 0.01 SOL lots with a 0.05 SOL band, pays the 3.5 bps fee, and books Phoenix funding where history exists (168 hourly points; earlier hours count as 0).

| | Unhedged | Hedged |
|---|---|---|
| Premium paid | −$113.71 | −$113.71 |
| Option payoff | +$74.10 | +$74.10 |
| Hedge price P&L | | +$2.37 |
| Funding | | +$0.97 |
| Fees (1,350 trades) | | −$7.34 |
| **Total** | **−$39.61** | **−$43.62** |
| Daily P&L std-dev | $1.17 | **$0.66** |

**Reading it honestly:** the pool paid 67% implied vol, but SOL realised only 57%. A long-option book loses in that market whether or not it hedges. Hedging cut daily swings by 44% but cost $4 more in total, mostly fees. That is the long-gamma trade-off described above, and this run shows it rather than hiding it. Raw output: [`docs/perps-hackathon/backtest.json`](docs/perps-hackathon/backtest.json).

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
pnpm --filter @aspire/worker dev  # worker + hedge keeper + /v1 API on :8787
pnpm --filter @aspire/app dev     # app; open /hedge (set WORKER_URL)
```

Read-only check from the command line:

```bash
pnpm --filter @aspire/worker exec tsx src/risk/live.ts   # devnet pool delta + Phoenix market + hedge target
curl localhost:8787/v1/hedge/status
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

- **Simulated hedge.** No Phoenix transactions, so fills assume the mark price with no slippage. That is reasonable at about $25–100 against Phoenix's SOL book, but it is still an assumption. Going live means registering a Phoenix account and swapping the simulated broker for Rise SDK order instructions; the keeper, caps and ledger stay the same.
- **Pool P&L is a delta approximation:** Σ pool delta × Δprice per 5 s tick. It ignores gamma within a tick and premium decay. Premiums paid are shown separately.
- **Settlement depends on Pyth Hermes.** The options program samples epochs from Hermes, so rounds can't settle while our Hermes key is not entitled. Opening and taking rounds use the on-chain push feed and still work.
- **Devnet, unaudited, test tokens.** The pool is small (about 43 USDC + 0.35 SOL), with on-chain caps of 40 USDC open notional and 2 USDC premium per day.
- **The keeper runs an off-chain Phoenix account.** On-chain ownership (a program-owned hedge account) is post-hackathon work.
