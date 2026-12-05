"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Window } from "@/components/site/bits";
import { cn } from "@/lib/utils";

const PROMPT = `You are adding SOL options to my app using Aspire (options infrastructure on Solana, v1: SOL).

Aspire gives you three things through one API:
- Board: signed liquidity for single puts/calls the pool buys: a price per SOL and a shared cap per strike.
  Many users can take it at their own size (0.05 to 1 SOL) until the strike is used. Prices re-sign every 30 s.
- RFQ: a firm 30 s quote for any structure (vanilla, vertical, butterfly, condor, iron_condor),
  with max gain, max loss and breakevens.
- Risk: the market-maker pool's delta and its SOL-PERP hedge (simulated at Phoenix prices).

Setup
1. Clone github.com/Shawnchee/aspire and run pnpm install (the SDK is packages/sdk; not on npm).
2. Set ASPIRE_API_URL=https://aspire-worker.onrender.com (hosted devnet worker; first call may take ~50 s).
3. Use the TypeScript SDK in packages/sdk:
     import { AspireClient } from "@aspire/sdk";
     const aspire = new AspireClient({ baseUrl: process.env.ASPIRE_API_URL });

Build
- An options screen: list aspire.board() cells with the liquidity left (remainingUsd of capUsd); a "Sell"
  button calls aspire.takeBoard({ quote: cell.quote, signature: cell.signature, taker: wallet, size }),
  which pays the signed price per SOL for that size. It never re-prices. Show the API's error text on a 409.
- A custom quote form: aspire.rfq({ structure, type, strikes, expiry, size, direction }).
  Show netPremiumUsd, maxGainUsd, maxLossUsd, breakevens and a countdown to expiresAt.
- Accept with aspire.acceptRfq(id). Only a vanilla the user sells executes (Solana devnet);
  it returns the plan params for the user's wallet to sign. Other structures are quote-only.
- A risk panel from aspire.risk() and aspire.hedgeStatus().

Rules
- Expiries are 08:00 UTC; prefer a Friday 3 to 20 days out.
- Show the API's error text when a quote is refused (e.g. "need ≥2 venues"). Never invent prices.
- Label it: options on devnet, hedge simulated at Phoenix mainnet prices.`;

const MCP = `# Claude Code: give your agent Aspire's tools
claude mcp add aspire -e ASPIRE_API_URL=https://aspire-worker.onrender.com \\
  -- pnpm --silent --dir /path/to/aspire --filter @aspire/mcp start

# Tools: get_quote, request_rfq, get_board, take_board_quote, pool_risk, hedge_status, risk_summary
# Then ask: "quote me a 66/68/70 SOL call butterfly for Friday"`;

const SDK = `import { AspireClient } from "@aspire/sdk";

const aspire = new AspireClient({ baseUrl: process.env.ASPIRE_API_URL! });

const board = await aspire.board();              // signed liquidity per strike
const cell = board.puts.find((c) => c.quote)!;
await aspire.takeBoard({ quote: cell.quote!, signature: cell.signature!, taker: wallet, size: 0.1 });
const q = await aspire.rfq({                     // custom quote, firm 30 s
  structure: "butterfly", type: "call",
  strikes: [66, 68, 70], expiry, size: 0.5, direction: "buy",
});
const risk = await aspire.risk();                // pool delta + hedge`;

const CURL = `curl $ASPIRE_API_URL/v1/board

curl -X POST $ASPIRE_API_URL/v1/board/take -H 'content-type: application/json' \\
  -d '{"quote":{...cell.quote...},"signature":"<cell.signature>","taker":"<wallet>","size":0.1}'

curl -X POST $ASPIRE_API_URL/v1/rfq -H 'content-type: application/json' \\
  -d '{"structure":"butterfly","type":"call","strikes":[66,68,70],
       "expiry":1796976000,"size":0.5,"direction":"buy"}'

curl $ASPIRE_API_URL/v1/risk`;

const TABS = [
  { id: "prompt", label: "Agent prompt", body: PROMPT },
  { id: "mcp", label: "MCP", body: MCP },
  { id: "sdk", label: "SDK", body: SDK },
  { id: "curl", label: "curl", body: CURL },
] as const;

/** Copy-paste setup for builders: a prompt for a coding agent, plus MCP / SDK / curl. */
export function AgentPrompt() {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("prompt");
  const [copied, setCopied] = useState(false);
  const cur = TABS.find((t) => t.id === tab)!;
  const copy = async () => {
    await navigator.clipboard.writeText(cur.body).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <Window
      title="~/build-on-aspire"
      actions={
        <button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] text-foreground/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}{copied ? "copied" : "copy"}
        </button>
      }
    >
      <div role="tablist" aria-label="Setup" className="flex gap-1 border-b border-ink px-3 pt-2">
        {TABS.map((t) => (
          <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={cn("rounded-t-md border border-b-0 px-3 py-1.5 font-mono text-xs transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", tab === t.id ? "border-ink bg-card text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {t.label}
          </button>
        ))}
      </div>
      <pre className="max-h-[420px] overflow-auto p-4 font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap"><code>{cur.body}</code></pre>
    </Window>
  );
}
