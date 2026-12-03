# Aspire: pitch sheet

## One line
Aspire is options infrastructure for Solana. Apps and AI agents can ask for a firm quote on any SOL option structure. Aspire's pool takes the other side and offsets the price risk with a SOL-PERP hedge priced on Phoenix.

## The problem (say it in 10 seconds)
Anyone can build an options UI on Solana. Almost nobody can be the counterparty, because whoever takes the other side carries SOL price risk they can't easily hedge on-chain. So option liquidity is thin and every app has to build its own desk.

## What Aspire is (three parts)
1. **RFQ.** Ask for a vanilla, spread, butterfly, condor or iron condor. You get one firm price for the package within milliseconds, valid for 30 s, with max gain, max loss, breakevens and the payoff chart. Each leg is priced from a consensus of Deribit, OKX, Bybit and Binance implied vols; at least two venues must agree.
2. **Pool plus hedge.** The options pool (Solana devnet) takes the other side. A keeper measures the pool's SOL delta every 5 s and holds the opposite SOL-PERP position. Fills are simulated at Phoenix's live mainnet mark, with its 3.5 bp taker fee and real funding. Hard limits: $100 hedge notional cap, 0.05 SOL rebalance band, kill switch.
3. **API, SDK, MCP.** The same quote is one HTTP call (`POST /v1/rfq`), one SDK method (`aspire.rfq()`), or one MCP tool (`request_rfq`). The MCP server has 5 tools: `get_quote`, `request_rfq`, `pool_risk`, `hedge_status`, `risk_summary`. Pricing and hedge sizing are plain code, no LLM.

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
