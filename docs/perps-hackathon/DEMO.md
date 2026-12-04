# Demo video script (2:30)

Target length 2:45 (hard cap 3:00). Screen-record at 1080p. Keep two badges visible all the time: **OPTIONS: SOLANA DEVNET** and **HEDGE: SIMULATED, PHOENIX MAINNET PRICES, NO MAINNET TX**. Add them as a lower-third overlay in editing.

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

## Script (5 Dec, API first): landing → infra + live API → app

Live: app `https://aspire-options.vercel.app`, API `https://aspire-worker.onrender.com`. Warm the API 2 min before recording (`curl …/v1/board/signer`; a cold start takes ~50 s). Keep a terminal tab ready.

| Time | On screen | Voiceover |
|---|---|---|
| 0:00 to 0:15 | `/` landing: "Options liquidity for Solana." Live strikes around the Phoenix mark. Click **Build on Aspire**. | "Options on Solana need a counterparty that can hedge. Aspire is that counterparty, as an API." |
| 0:15 to 0:45 | Terminal: `curl https://aspire-worker.onrender.com/v1/board` and show signed quotes (premium, `validUntil`, signature). Then `/infra` → **Add options to your app**: flip the Agent prompt / MCP / SDK / curl tabs, click copy. | "This is the live API. Signed quotes for puts and calls, priced from the median of four venues: Deribit, OKX, Bybit and Binance. No install: any app or agent calls it over REST, or uses our SDK or MCP server. Here's the prompt a builder pastes into their agent." |
| 0:45 to 1:05 | `/trade`. Click Sell at 0.1 SOL, connect the wallet, sign, then show the devnet tx link and **View plan**. | "Here's an app built on that API. Pick a signed quote, sign in your wallet, done. A devnet plan opens, and the pool is the buyer." |
| 1:05 to 1:35 | `/rfq`. Bought call butterfly, ATM ± $2, 0.5 SOL, default Friday. Show the firm quote and countdown, the payoff, "Aspire's side" (delta + hedge), then the API panel. Zoom on `execution.onchain: false`. | "Anything custom goes through the RFQ: spreads, butterflies, condors. One firm quote, and the pool's hedge beside it. Same thing as one API call. Limits: only a sold put or call executes on devnet today. This butterfly is quote and risk only, and firm means our worker honours it, not the program." |
| 1:35 to 1:55 | Claude with the `aspire` MCP: ask for the same butterfly. Show the `request_rfq` call and the answer. | "Agents get the same quote through MCP. The model prices nothing. Pricing and hedge sizing are plain code." |
| 1:55 to 2:15 | `/hedge`: pool delta, Phoenix mark, hedge in lots, net delta near zero, `mode: simulated`, hedged vs unhedged P&L. | "This is the protocol's side. Every five seconds the keeper holds the opposite SOL-PERP, with fills simulated at Phoenix's live mark, fee and funding. No mainnet transactions." |
| 2:15 to 2:30 | Backtest table: Total −$39.61 unhedged vs −$44.64 hedged; std dev $1.17 vs $0.65. | "Straight result over 96 days: hedging lost a bit more, mostly fees, and cut daily swings by 44%. It removes direction risk, not vol risk." |
| 2:30 to 2:45 | Card: "v1 SOL → BTC, ETH next · real Phoenix execution · on-chain multi-leg". App + API URLs, repo. Badges up. | "v1 is SOL. Next: more assets, real Phoenix execution, multi-leg settlement on-chain. The API is live today. Aspire." |

## Notes for the take

- Keep sentences short. If a take runs over 3:00, cut the MCP beat to one tool call and shorten the backtest voiceover. Do not cut the limits.
- Never say "live on mainnet", "executed" or "settled" about anything here. Say "simulated" and "devnet".
- If the worker shows `halted:true`, stop and fix it. If a quote returns 422 "need ≥2 venues", pick a later Friday and re-request.
- The quote spread is wide (recently $0.41 for a fly with $0.09 fair). That is honest: each leg is priced at Aspire's bid/ask from venue vols. Don't hide it; if asked, netting the package spread is a next step.
- Thanks card (optional, 2 s): "RPC by Helius".
