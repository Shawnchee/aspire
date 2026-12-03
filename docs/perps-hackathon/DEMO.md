# Demo video script (2:30)

Target length 2:30 (hard cap 3:00). Screen-record at 1080p. Keep two badges visible all the time: **OPTIONS: SOLANA DEVNET** and **HEDGE: SIMULATED, PHOENIX MAINNET PRICES, NO MAINNET TX**. Add them as a lower-third overlay in editing.

## Pre-recording checklist

1. Start the worker (from the repo root). Port 8799 matches the app command below:
   `PORT=8799 pnpm --filter @aspire/worker dev`
2. Check it: `curl -s localhost:8799/v1/hedge/status` shows `"mode":"simulated"`, `halted:false`, and one fill.
3. Start the app (from `app/`):
   `WORKER_URL=http://localhost:8799 npx next dev --webpack -p 3000`
   Open `http://localhost:3000/rfq` and `http://localhost:3000/hedge` in two tabs.
4. MCP config. Claude Code:
   `claude mcp add aspire -e ASPIRE_API_URL=http://localhost:8799 -- pnpm --silent --dir "$PWD" --filter @aspire/mcp start`
   Claude Desktop (`claude_desktop_config.json`): server `aspire`, command `pnpm`, args `["--silent","--dir","/ABSOLUTE/PATH/TO/aspire","--filter","@aspire/mcp","start"]`, env `ASPIRE_API_URL=http://localhost:8799`. Restart Desktop, then confirm the `aspire` tools show up (`request_rfq` among them).
5. Pick the expiry first: a Friday 08:00 UTC between 3 and 20 days out (on 8 Dec: Fri 11 Dec, or Fri 18 Dec if 11 Dec returns 422). Expiries under ~2 days are often listed by only one venue and return "need ≥2 venues". The /rfq page defaults to that Friday. Have the prompt ready, with strikes around spot on the day (ATM ± $2): "Quote me a 66/68/70 call butterfly, 0.5 SOL, expiring Friday 11 Dec 08:00 UTC."
6. Show a **bought** butterfly. A sold narrow-wing butterfly or condor is refused on purpose ("no fair two-sided quote") when venue spreads are wide. Dry run the butterfly once so the pricer is warm. Quotes last 30 s, so click Accept-or-not within one take and re-request if it shows `expired`.
7. Have `docs/perps-hackathon/backtest.txt` or the README backtest table open in a third tab.
8. Make sure no `.env`, `keys/` or terminal with secrets is on screen. Hide the bookmarks bar.
9. Three pool-taken devnet rounds exist (3 Dec, tx links in the README). Say "taken", never "settled": they cannot settle while Hermes refuses our key.
10. Re-read the numbers on screen just before recording and say what the screen says, not what is written below. Figures below are from 2 Dec 2026.

## Flow (4 Dec): landing → infra → app
1. **`/` landing (5 s):** "Options liquidity for Solana." The `~/quote` card shows live strikes around the Phoenix mark. Click **Build on Aspire**.
2. **`/infra` (20 s):** the live `~/hedge-keeper` numbers and the SDK snippet. Scroll to **Add options to your app**, flip through the tabs (Agent prompt, MCP, SDK, curl) and click copy. Say: "Any app or agent plugs in here." Click **See the demo app**.
3. **`/trade` board (15 s):** ready prices for selling puts and calls to the pool. Click Sell on one at size 0.1 and show the devnet plan. Say: "That's the one-click path. For anything custom, use the RFQ." Then go to `/rfq` and continue with the script below from 0:20.

Re-time the table below by about 20 s to fit this in, so trim the 0:00 to 0:20 intro to one line.

## Script

| Time | On screen | Voiceover |
|---|---|---|
| 0:00 to 0:20 | Title card "Aspire: options RFQ with a built-in hedge" (or the home page: hero, live hedge numbers, SDK snippet). Then a plain slide: "Who takes the other side of an option on Solana?" with the two badges. | "Anyone can ask for an option quote on Solana. Nobody can answer, because whoever takes the other side can't hedge it. Aspire is that counterparty. Its pool takes the other side and hedges the delta with SOL-PERP priced on Phoenix." |
| 0:20 to 1:00 | `/rfq`. Choose butterfly, calls, the ATM centre strike with $2 wings (66/68/70 at SOL ≈ $68), size 0.5, the default Friday expiry. Click request firm quote. Show the 30 s countdown. Pan across: payoff chart, net premium, max loss, max gain, breakevens (read them off the screen), then the "Aspire's side" panel (its delta change and the Phoenix hedge), then the API panel with the same request as JSON. Zoom on `execution.onchain: false`. | "Here I build a butterfly. One click, one firm quote. Net cost, max loss, max gain, breakevens. This panel is Aspire's side: its delta change, and the perp it would hold to hedge it. This one is tiny, so the hedge is zero lots. And here is the same call as an API request. I want to be clear about the limits. Only a vanilla that you sell can execute on-chain today, on devnet. This butterfly is quote and risk only. And 'firm' means our worker honours it for 30 seconds. The program doesn't enforce it." |
| 1:00 to 1:25 | Claude Code or Claude Desktop with the `aspire` MCP connected. Type the prompt from the checklist. Show the `request_rfq` tool call, the result, and the model reading out the premium, max loss and hedge. | "Now an agent. Claude has Aspire as an MCP server. I ask for the same butterfly in plain English. It calls `request_rfq`, gets the same quote, and reads it back. The model doesn't price anything. Pricing and hedge sizing are plain code, no LLM." |
| 1:25 to 1:55 | `/hedge`. Point at: pool delta (devnet), Phoenix mark and funding, the hedge position in lots, net delta near zero, the fill row marked simulated, then the hedged vs unhedged P&L chart. Show the `mode: simulated` label. | "This is the pool behind the quotes. Its delta, measured every five seconds from the devnet pool. The hedge keeper holds the opposite SOL-PERP position, with fills simulated at Phoenix's live mainnet mark, plus its 3.5 basis point fee and real funding. No mainnet transactions. Hedged and unhedged P&L are shown side by side, and it says so when hedging loses." |
| 1:55 to 2:15 | The backtest table (README or `backtest.txt`). Highlight Total row (−$39.61 unhedged, −$44.64 hedged) and std-dev row ($1.17 vs $0.65). | "We backtested 96 days of Phoenix SOL candles. I'll show you the result straight. Hedging lost more than not hedging: minus $44.64 against minus $39.61, mostly fees. It cut daily swings by 44%. The pool was long options and SOL realised less vol than it paid for. Hedging doesn't fix that. It removes the directional risk." |
| 2:15 to 2:30 | Slide with three bullets: "Multi-leg settlement on-chain, starting with vertical spreads" · "Real Phoenix execution with a program-owned hedge account" · "Settlement from a Pyth plan that includes crypto feeds". Final card: repo URL and `@aspire/sdk` · `@aspire/mcp`. Keep badges up. | "Next: settle multi-leg structures on-chain, starting with vertical spreads, and move from simulated fills to real Phoenix execution. The pool has taken real rounds on devnet; settlement waits on Pyth access. What works is the quote, the risk and the hedge, as infrastructure any app or agent can call. Aspire." |

## Notes for the take

- Keep sentences short. If a take runs over 3:00, cut the MCP beat to one tool call and shorten the backtest voiceover. Do not cut the limits.
- Never say "live on mainnet", "executed" or "settled" about anything here. Say "simulated" and "devnet".
- If the worker shows `halted:true`, stop and fix it. If a quote returns 422 "need ≥2 venues", pick a later Friday and re-request.
- The quote spread is wide (recently $0.41 for a fly with $0.09 fair). That is honest: each leg is priced at Aspire's bid/ask from venue vols. Don't hide it; if asked, netting the package spread is a next step.
- Thanks card (optional, 2 s): "RPC by Helius".
