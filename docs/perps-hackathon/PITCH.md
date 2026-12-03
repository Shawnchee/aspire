# Aspire: pitch sheet

## One line
Aspire is delta-hedged options infrastructure for Solana (v1: SOL). Apps and AI agents take a standing quote from the board or ask for a custom one by RFQ. Aspire's market-maker pool takes the other side and offsets the price risk with a SOL-PERP hedge priced on Phoenix.

## The problem (say it in 10 seconds)
Anyone can build an options UI on Solana. Almost nobody can be the counterparty, because whoever takes the other side carries SOL price risk they can't easily hedge on-chain. So option liquidity is thin and every app has to build its own desk.

## What Aspire is (three parts)
1. **RFQ.** Ask for a vanilla, spread, butterfly, condor or iron condor. You get one firm price for the package within milliseconds, valid for 30 s, with max gain, max loss, breakevens and the payoff chart. Each leg is priced from a consensus of Deribit, OKX, Bybit and Binance implied vols; at least two venues must agree.
2. **Pool plus hedge.** The options pool (Solana devnet) takes the other side. A keeper measures the pool's SOL delta every 5 s and holds the opposite SOL-PERP position. Fills are simulated at Phoenix's live mainnet mark, with its 3.5 bp taker fee and real funding. Hard limits: $100 hedge notional cap, 0.05 SOL rebalance band, kill switch.
3. **API, SDK, MCP.** The same quote is one HTTP call (`POST /v1/rfq`), one SDK method (`aspire.rfq()`), or one MCP tool (`request_rfq`). The MCP server has 5 tools: `get_quote`, `request_rfq`, `pool_risk`, `hedge_status`, `risk_summary`. Pricing and hedge sizing are plain code, no LLM.

## v1 scope, and what comes next
**v1 (this build): SOL options on Solana devnet, from a market-maker pool.**
- **Market-maker pool, not an AMM.** There is no price curve and no public liquidity providers. A pricing engine sets every quote, the pool takes the trade, and the keeper delta-hedges it. The team funds the pool on devnet.
- **Two ways to trade:**
  - **Board:** standing firm quotes for single puts and calls, so a user can take one in one click.
  - **RFQ:** a custom quote for anything else (spread, butterfly, condor, iron condor).
- **On-chain today:** a single option the user sells, which the pool buys. Everything else is quote and risk only.

**Next: more assets on Solana.**
- BTC and ETH first. Options settle in USDC against a Pyth price, so the underlying token doesn't need to live on Solana. Each asset needs two things: option quotes from at least two venues, and a Solana perp to hedge with.
- After that: multi-leg settlement on-chain, outside liquidity providers, and hedging as a service for other teams' pools.

**The moat** isn't the RFQ form. It's the combination: venue-consensus pricing, a counterparty that hedges itself, and one API, SDK and MCP surface on top. A team that wants options on Solana would otherwise have to build all three.

## How to frame the infra
**Aspire is a delta-hedged options liquidity layer for Solana.** An app plugs in and gets two things it would otherwise have to build:
1. **A price:** firm quotes from the median of four exchanges' volatility.
2. **A counterparty that manages its own risk:** Aspire's pool takes the trade, and its keeper delta-hedges with Phoenix SOL-PERP.

The app never runs a desk, holds inventory or hedges anything. It makes one call.

| Layer | What it does | How you reach it |
|---|---|---|
| Pricing | Median venue vol → Black-Scholes → firm 30 s quote | `POST /v1/rfq`, `aspire.rfq()`, MCP `request_rfq` |
| Pool | Takes the other side (devnet) | `aspire.acceptRfq()` returns the devnet plan to sign |
| Delta hedge | Measures pool delta every 5 s and holds the opposite SOL-PERP | `aspire.risk()`, `hedgeStatus()`, `fills()`, `history()`; MCP `pool_risk`, `hedge_status` |
| Transparency | Every hedge fill, the funding paid, and hedged vs unhedged P&L are public | `/v1/hedge/fills`, `/v1/hedge/history`, the /hedge page |

Line: "Anyone can offer SOL options in one API call. Aspire prices them, takes the other side, and delta-hedges the risk on Phoenix, and you can audit every step through the same API."

Be accurate about one point: anyone can *use* Aspire's hedged pool. The hedge engine (`worker/src/risk/delta.ts`, `worker/src/hedge/`) is not yet a library other teams can point at their own pool. Offering hedging as a service for other pools is the next step.

## How a price is made (say this, it matters)
1. **Collect.** Every few seconds Aspire reads SOL option quotes from Deribit, OKX, Bybit and Binance.
2. **Clean.** It drops quotes that have no bid, a spread that's too wide, or stale data. At least 2 venues must be left, or there is no quote.
3. **Agree.** It turns each venue's prices into implied volatility (how much the market expects SOL to swing) and takes the **median**.
4. **Price.** Black-Scholes turns that volatility, SOL's price, the strike and the time left into a fair price.
5. **Quote.** Aspire sets its buy and sell prices around fair. For a combo, each leg is priced this way and summed into one firm price, valid for 30 s.

Line: "No one at Aspire sets prices. We take the median volatility from four options exchanges and price with Black-Scholes, all in plain code."

**Settlement** uses Pyth: at expiry the devnet program reads SOL's price from Pyth Hermes. Hermes now needs a paid plan for crypto feeds, so devnet rounds unwind instead: the pool gets its WSOL back and the user keeps the premium.

## Delta hedging, worked example
Delta is how much an option's value moves when SOL moves $1.

1. SOL is $68. The pool buys a put on 1 SOL that pays if SOL ends below $66. Its delta is about **−0.30**: SOL −$1 means the put gains about $0.30, and SOL +$1 means it loses about $0.30. The pool now acts as if it were **short 0.30 SOL**.
2. The keeper goes **long 0.30 SOL of SOL-PERP** (Phoenix price, simulated fill).

| SOL moves | Put | Perp (long 0.30) | Total |
|---|---|---|---|
| −$1 → $67 | +$0.30 | −$0.30 | ≈ $0 |
| +$1 → $69 | −$0.30 | +$0.30 | ≈ $0 |

3. Delta changes as SOL moves. If SOL falls to $66, the put's delta might be −0.50, so the keeper buys 0.20 more. It checks every 5 s and trades only when it is off by more than 0.05 SOL.

**What it does not remove:** big jumps between checks (gamma), and whether SOL actually moves more or less than the volatility the pool paid for. Each rebalance also pays a 3.5 bp fee plus funding. Backtest (96 days): hedged −$44.64 vs unhedged −$39.61, with 44% lower daily swings. The hedge cuts direction risk; it doesn't earn.

**How the pool earns:** from the gap between its quote and fair value, buying a little below fair and selling a little above. Hedging protects that gap from SOL's direction.

Line: "The pool buys options, which leaves it exposed to SOL's direction. Every 5 seconds a keeper cancels that out with an opposite SOL-PERP position at Phoenix's live price."

## Who uses it
- Wallets and trading apps that want an options tab without running a desk.
- AI agents: "quote me a 66/68/70 call butterfly" works today through MCP.
- Users who sell a SOL put or call: that vanilla executes as a real devnet round the pool takes (Earn).

## Proof (what is real)
- 3 pool-taken rounds on devnet, tx links in the README.
- The live hedge page: pool delta, hedge position, net delta near zero, hedged vs unhedged P&L. Read the numbers off the screen on the day.
- Backtest on 96 days of Phoenix SOL candles: hedging lost more (−$44.64 vs −$39.61, mostly fees) but cut daily P&L swings by 44% (std dev $0.65 vs $1.17). We show that straight.
- Stress test, 3 Dec: 100 parallel quotes, all answered, p95 under 50 ms. Bad input is rejected with clear reasons. Quotes expire at 30 s. An accepted quote can't be accepted twice. Expired quotes are refused. The worker's 249 tests pass.

## Limits (say them before a judge asks)
- Options run on **devnet**. The hedge is **simulated** at Phoenix mainnet prices: no mainnet transactions.
- Only a vanilla the requester **sells** executes on-chain. Multi-leg structures are quote and risk only.
- "Firm" means our worker honours it for 30 s. The program does not enforce it.
- Rounds cannot settle yet: Pyth's Hermes needs a paid plan for crypto feeds since Aug 2026, so a round that can't settle unwinds safely (the pool gets its collateral back, the user keeps the premium).
- Spreads are wide. Each leg is priced at Aspire's bid/ask, so a butterfly recently quoted $0.41 against $0.09 fair.
- Coverage depends on the venues. Right now usually Deribit and Bybit have usable quotes, so expiries under ~2 days or past ~3 weeks can return "need ≥2 venues".

## Likely judge questions
- **Why is the hedge simulated?** A team decision: no mainnet transactions during the hackathon. Sizing, prices, fees and funding are real; only the order isn't sent. Going live means a program-owned Phoenix account.
- **Why not settle multi-leg on-chain?** The options program (built before the hackathon) only lets the pool buy single puts and calls. Vertical spreads are the next step.
- **Why is the spread so wide?** Per-leg bid/ask on wide SOL vols. Netting the spread at package level would tighten it.
- **Hedging lost money in the backtest. Why hedge?** The pool is long options and SOL realised less vol than it paid. The hedge removes direction risk; it doesn't create edge.
- **Where is the AI?** Only in the MCP surface. Prices and hedge sizes are deterministic code.

## What else to show (if there is time)
1. **A pool-taken round on Solana Explorer** (10 s). The strongest proof that something real happens on-chain.
2. **The API tab** on /rfq: switch to `curl` to show it is one HTTP call.
3. **Accept on a sold vanilla put** (/rfq, Vanilla → Put → Sell): it returns the devnet plan to sign. That is the bridge from quote to on-chain round.
4. **The safety refusals**, one line: a sold narrow butterfly is refused instead of quoted at a loss to the user.

Don't show: Earn's "Describe your goal" box (untested), or a sold butterfly as the main demo.
