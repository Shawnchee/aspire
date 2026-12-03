# PRD: Aspire

**Hackathon:** Solana "Perps and Prediction Markets" (hackathons.solana.com). Submissions close **Tue 8 Dec 2026, 4:00 pm ET**.
**Repo:** `~/Desktop/projects/aspire` (cloned from the options-program repo with full history, branch `phoenix-hedge`).
**Baseline:** tag `pre-perps-hackathon` (`664074d`, 7 Oct 2026). Everything after this tag is hackathon work. Judges score only that, so the README links the diff.

## 1. One line

Aspire's options pool buys options from users. Aspire keeps that pool delta-neutral with perps on Phoenix, and opens the pool to other apps through a quote API, an SDK and an MCP server. The pool becomes options infrastructure, not just one app's counterparty.

## 2. Problem

- No options market works on Solana. Whoever takes the other side of an option can't hedge, so nobody quotes. Aspire had the same problem: its counterparties are two of our own maker bots.
- Aspire's pool already takes the other side of rounds (`pool_take_round`). Today it carries every price move unhedged, so it can't size up safely or quote for anyone else.
- Phoenix now lists 110 liquid perps on Solana, so the hedge is possible on-chain.

## 3. Who it is for

1. **Apps that want to offer options yield** (wallets, vaults, Aspire-style apps). They call one quote API and get a real counterparty without running a desk.
2. **Pool LPs.** They earn the gap between the premium the pool pays and the gamma the hedging captures, plus Lend interest on idle cash, instead of carrying open price risk.
3. **AI agents.** They can request a quote or read the pool's risk through MCP.

## 4. What exists vs what is new

| Piece | Status |
|---|---|
| Anchor program: plans, rounds, auctions, epochs, Pyth settlement, Jupiter Lend, pool with LP shares | **Exists (Aspire).** Small changes only, if any |
| Pricer: Black-Scholes, IV consensus from 4 venues | **Exists.** Reused to compute deltas |
| Next.js app, worker, Supabase | **Exists.** Extended |
| **Risk engine:** net pool delta from reserves plus open option positions | **New** |
| **Phoenix hedge keeper:** keeps a SOL-PERP position matched to pool delta, with bands and limits | **New** |
| **Hedge ledger and P&L:** premium, gamma P&L, funding, fees, versus an unhedged pool | **New** |
| **Quote API and TypeScript SDK** for outside apps | **New** |
| **MCP server** (`get_quote`, `pool_risk`, `hedge_status`) | **New** |
| **`/hedge` dashboard page** | **New** |
| Phoenix Flight builder registration (fee share on hedge orders) | **New, stretch** |

## 5. How it works

```
User sells a put/call round on Aspire (devnet)
        │ pool_take_round: pool pays premium, now LONG the option
        ▼
Risk engine (worker, every ~5 s)
  pool delta = free + reserved WSOL
             + Σ open long puts  × BS put delta  × size
             + Σ open long calls × BS call delta × size
             (receivables from exercised rounds included)
        │ target hedge = −pool delta × hedge ratio
        ▼
Hedge keeper → Phoenix SOL-PERP (mainnet, real, small)
  rebalance only when |target − current| > band
  limits: max notional, max leverage, stale-price halt, kill switch
        ▼
Ledger → Supabase → /hedge page + MCP + API
```

**Economics, stated honestly:**
- The pool is long options, so it is long gamma. Hedging turns it into a pure volatility buyer.
- It profits when SOL's realised volatility beats the implied volatility it paid. It loses theta, perp fees and funding when SOL stays quiet.
- The dashboard shows each part separately. When hedged loses to unhedged, we show that too.

## 6. Decisions made

| Decision | Choice | Why |
|---|---|---|
| Network | **Options on devnet, hedge on Phoenix mainnet** | Phoenix is mainnet-only. Deploying Aspire to mainnet costs several SOL and Aspire is unaudited. The split is labelled everywhere |
| Underlyings | **SOL only, keeper built generic** | Aspire is physically settled in SOL. Each keeper market is one config entry (`asset → phoenix symbol`) |
| Hedge account | **Keeper-operated Phoenix account**, not a program PDA | PDA trading via CPI is unverified. Labelled as such. On-chain ownership is post-hackathon |
| Hedge size | **1:1 with devnet pool delta**, capped (e.g. max $100 notional) | Real money stays small. If Phoenix's minimum size is above the pool's delta, scale by a fixed, labelled factor |
| AI | **Interface only.** MCP tools plus plain-English risk summaries | Rules size the hedge. The LLM never sets sizes or prices (same rule as the options program) |
| Repo | Branch now, own repo before submission | Keeps history, so the diff from the tag is clear |
| **Hedge execution (2 Dec, supersedes "real but small on mainnet")** | **Simulated fills at Phoenix mainnet live prices** (mark, 3.5 bps taker fee, real hourly funding). No mainnet transactions | User decision: no mainnet. Phoenix is mainnet-only and gated. Sizing, bands, caps and ledger are real; only the fill is simulated. Labelled `simulated` in API, UI and README |
| **Round desk (2 Dec)** | **Fixed rules, no LLM** (`worker/src/desk/rules.ts`). `DESK_MODE=llm` restores the pre-hackathon agent desk | Matches the rule "no LLM in sizing or pricing": the agent desk chose round size and expiry. Also no Z.ai cost |

## 7. Requirements

### Must (demo blockers)
1. **Risk engine** reads Pool, open Rounds and reserves via the existing chain client, and computes pool delta with `pricer/bs.ts`. Unit tests on known cases (put ITM/OTM, mixed book, exercised receivable).
2. **Phoenix client** using `@ellipsis-labs/rise`: register account, deposit USDC, read position, place market orders, read mark price and funding.
3. **Hedge keeper loop:** band-based rebalance, hedge ratio config, max notional and leverage caps, halts on stale devnet or Phoenix price, manual kill switch, dry-run mode.
4. **Ledger:** every hedge fill and funding payment stored. P&L per round and cumulative, against an unhedged baseline.
5. **`/hedge` page:** pool delta, hedge position, net delta over time, P&L breakdown, Phoenix tx links (mainnet) next to Aspire tx links (devnet).
6. **Quote API:** `GET /v1/quote?side=put&strike=&size=&expiry=` returns the price the pool would pay and its delta. SDK wraps it plus `take_round`.
7. ~~**Real run:** at least 3 rounds taken by the pool and hedged on Phoenix mainnet, with tx links in the README.~~ **Now:** at least 3 rounds taken by the pool on devnet (tx links) and hedged in the simulator at live Phoenix prices, with the fill log in the README.

### Should
8. MCP server exposing quote, risk and hedge status.
9. Plain-English risk summary on `/hedge` (LLM reads numbers only).
10. Backtest: replay SOL hourly history with Aspire's round schedule, hedged vs unhedged.

### Added 2 Dec (user decision)
11. **RFQ for option structures:** vanilla, vertical spread, butterfly, condor, iron condor. Firm 30 s quotes (per-leg pricing, net premium, max gain/loss, breakevens, delta, Phoenix hedge) in the API, SDK and MCP. On-chain execution only for a vanilla the requester sells; multi-leg settlement would need program changes (stretch: vertical spread).

### Won't (this hackathon)
- Cash-settled options and stock/gold underlyings (the next step: the keeper is already generic).
- Mainnet options program, PDA-owned Phoenix account, Flight fees (stretch only).

## 8. Day plan

| Day | Date | Work |
|---|---|---|
| 0 | Wed 2 Dec | **Gates (section 9).** Branch, PRD, Phoenix wallet sign-up |
| 1 | Thu 3 Dec | Risk engine + tests. Phoenix client, read-only |
| 2 | Fri 4 Dec | Phoenix orders on mainnet with $20. Hedge keeper in dry-run against live devnet pool |
| 3 | Sat 5 Dec | Keeper live. Ledger. First real hedged rounds |
| 4 | Sun 6 Dec | `/hedge` page. Quote API + SDK |
| 5 | Mon 7 Dec | MCP, risk summary, README, real-run table, demo video |
| 6 | Tue 8 Dec | Move to own repo, final checks, submit **before 4 pm ET (5 am Wed MYT)** |

Clash: Reverie's DLMM ownership test is also on 3–4 Dec. Decide which slips.

### Progress log

**Day 0–1 (Wed 2 Dec)**
- Done: gates checked (results below); `CLAUDE.md` retargeted; old docs marked as history; mainnet hedge wallet created (`5Nfa…qRrL`, unfunded); risk engine + tests (Day 1 work, pulled forward); read-only Phoenix client and live check script.
- Gate results:
  - SOL-PERP exists (`SOL`, 0.01 SOL lots ≈ $0.72, taker 3.5 bps, hourly funding, 25x). Fits a $20–100 hedge with no scale factor.
  - Rise SDK covers register, deposit, market order and reads from Node with a plain keypair (docs; reads verified live). It uses `@solana/kit`, not web3.js v1.
  - **Blocked: Phoenix access.** Exchange `gated: true`; hedge wallet not whitelisted; the hackathon offers no codes. A no-code register path exists, but whether that account can trade is unverified. After register, `account().canPlaceMarketOrder` answers it without trading.
  - **Blocked: Aspire settlement.** The Pyth Hermes key is no longer entitled to the SOL feed (403), so epochs can't be sampled and the pricer has no spot. On-chain push feed is fresh, so open/take still pass their spot check. Supabase project doesn't resolve (paused or deleted).
  - Hackathon rules: extending a project is allowed; only hackathon work is scored; say what's new. Start date not published.
- Slipped: devnet keeper run (open/take a round) — waits on the Hermes fix.


## 9. Day-0 gates (stop or change plan if any fail)

1. **Phoenix access:** can our wallet register and trade, or is it waitlisted (the docs have an invite-status endpoint)?
2. **SOL-PERP exists**, and its **minimum order size** fits a $20–100 hedge.
3. **Rise SDK works from Node** with a plain keypair (register, deposit, market order).
4. **Aspire devnet still live:** worker, pool funded, rounds still being taken.
5. **Hackathon rules:** start date (is work since the tag in scope?) and that extending a prior hackathon project is fine with disclosure.

## 10. Risks

| Risk | Mitigation |
|---|---|
| Different networks look like a fake hedge | Label it. Link both explorers. Explain that Phoenix is mainnet-only |
| Phoenix gated or minimum too large | Scale factor; or fall back to Jupiter Perps SOL (also mainnet) |
| Hedging loses money in a quiet market | Show it honestly. That is the long-gamma trade-off, not a bug |
| Judges see "the old options app again" | The diff link, the "new" table above, and the infra framing (API/SDK/MCP) |
| Keeper bug opens a big position | Hard caps in code, dry-run first, kill switch, tiny funding |

## 11. Pitch

"Options don't exist on Solana because nobody can hedge them. Aspire takes the other side of options, hedges every one on Phoenix, and lets any app or agent get a quote with one call."

**Day 1–4 work, pulled into Wed 2 Dec (afternoon)**
- Done: decision to simulate the hedge (no mainnet). Built the hedge keeper and simulated broker, ledger, `/v1` API (risk, hedge, quote, summary), `@aspire/sdk`, `@aspire/mcp`, `/hedge` page, Supabase migration, backtest, README. Private repo `github.com/Shawnchee/aspire`. 233 worker + 7 SDK + 5 MCP tests pass. Live run: the keeper hedged the real devnet pool delta (0.3476 SOL → 35 lots at $72.41).
- Blocked: devnet rounds taken by the pool (Must 7). The devnet Pyth push feed was 16 min stale, the program needs ≤ 300 s, and the Hermes key is not entitled, so we can't refresh the feed. The AI desk also vetoed one proposal on wording (Aspire guardrail). Fix: a Pyth API key (free trial at app.pyth.com) lets the keeper refresh the feed and settle epochs.
- Not built: Supabase mirror of the ledger (project offline; file store in use). Phoenix Flight registration (stretch, needs mainnet).

**Thu 3 Dec**
- Done: Must 7. The devnet push feed updates hourly and always just after the quick windows, so we raised the asset's `max_spot_age_secs` to 4,200 s (admin `update_asset`, devnet only, stated in the README). The pool took 3 rounds (06:20, 06:50, 06:51 UTC) and the keeper rebalanced the simulated hedge. Rules desk now skips zero premiums. Home page rebuilt around the infra.
- Blocked, accepted: settlement. Since 26 Aug 2026 Hermes needs a key and crypto feeds are not on the free plan; the hourly push feed can't fill 10 s buckets. Rounds unwind safely instead. Stated as a limit.
