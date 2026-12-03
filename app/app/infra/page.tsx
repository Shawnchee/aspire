import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { LiveStats } from "@/components/landing/live-stats";
import { Window } from "@/components/site/bits";
import { AgentPrompt } from "@/components/landing/agent-prompt";

const PILLARS = [
  {
    tab: "~/rfq",
    title: "RFQ for option structures",
    body: "Vanillas, spreads, butterflies and condors on SOL. Firm 30 s quotes, priced from a consensus of Deribit, OKX, Bybit and Binance vols (two must agree).",
    href: "/rfq",
    cta: "Request a quote",
  },
  {
    tab: "~/hedge",
    title: "Delta hedge on Phoenix",
    body: "The pool's SOL delta is offset with SOL-PERP at Phoenix's live mark. $100 cap, kill switch, hedged vs unhedged P&L.",
    href: "/hedge",
    cta: "See the hedge",
  },
  {
    tab: "~/api",
    title: "API, SDK and MCP",
    body: "One quote, three ways: HTTP call, SDK method or MCP tool.",
    href: "/rfq#api",
    cta: "See the code",
  },
];

const SNIPPET = `import { AspireClient } from "@aspire/sdk";

const aspire = new AspireClient({ baseUrl: ASPIRE_API });

const q = await aspire.rfq({
  structure: "butterfly", type: "call",
  strikes: [66, 68, 70], expiry, size: 0.5,
  direction: "buy",
});

q.netPremiumUsd;   // firm for 30 s
q.maxGainUsd;      // payoff analytics
q.breakevens;
q.hedge.perpSol;   // Aspire's Phoenix hedge`;

const STEPS = [
  { title: "Request", body: "Ask for a structure: legs, expiry, size, side." },
  { title: "Price", body: "Each leg priced from venue vols; at least two must agree." },
  { title: "Hedge", body: "Delta change sized in SOL-PERP lots, rebalanced in a band." },
];

const btn = "inline-flex h-11 items-center gap-2 rounded-lg border border-ink px-5 font-mono text-sm transition-colors duration-100 ease-in-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:translate-y-px";

export default function Home() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <section className="grid gap-8 lg:grid-cols-[1.1fr_1fr] lg:items-start">
        <div className="flex flex-col gap-4">
          <p className="self-start rounded border border-ink bg-warning-soft px-2 py-0.5 font-mono text-xs text-warning-foreground">
            options: solana devnet · hedge: simulated at phoenix mainnet prices
          </p>
          <h1 className="title-box font-display text-[34px] leading-[1.05] text-balance sm:text-5xl lg:text-[56px]">
            Options infrastructure for Solana.
          </h1>
          <p className="max-w-xl rounded-lg border border-ink/15 bg-card/90 px-4 py-3 text-sm text-pretty text-muted-foreground sm:text-[15px]">
            Firm SOL option quotes, delta-hedged with SOL-PERP on Phoenix. One API, SDK and MCP tool.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="#build" className={`${btn} bg-ink text-background hover:bg-ink/80`}>
              Build on it <ArrowRight className="size-4" aria-hidden />
            </Link>
            <Link href="/trade" className={`${btn} bg-card hover:bg-ink hover:text-background`}>
              See it in an app
            </Link>
            <Link href="/hedge" className={`${btn} bg-card hover:bg-ink hover:text-background`}>
              See the hedge
            </Link>
          </div>
          <LiveStats />
        </div>
        <Window title="~/sdk" actions={<span className="font-mono text-[11px] text-foreground/70">also: REST · MCP request_rfq</span>}>
          <pre className="overflow-x-auto p-4 font-mono text-[12.5px] leading-relaxed whitespace-pre"><code>{SNIPPET}</code></pre>
        </Window>
      </section>

      <section id="build" aria-labelledby="build-h" className="mt-12 grid scroll-mt-24 gap-6 lg:grid-cols-[1fr_1.4fr] lg:items-start">
        <div className="flex flex-col gap-3">
          <h2 id="build-h" className="title-box self-start font-display text-2xl sm:text-3xl">Add options to your app</h2>
          <p className="text-sm text-pretty text-muted-foreground">Paste the prompt into your coding agent, or plug Aspire into Claude as an MCP server. Your app gets prices, a counterparty and a hedge without running a desk.</p>
          <ol className="grid gap-2 text-sm">
            {["Point at the Aspire API", "Show the board, or ask for a custom quote", "Accept: the user signs on devnet"].map((t, i) => (
              <li key={t} className="flex items-center gap-3"><span className="num grid size-6 shrink-0 place-items-center rounded-full border border-ink font-mono text-xs">{i + 1}</span>{t}</li>
            ))}
          </ol>
          <Link href="/trade" className={`${btn} mt-2 self-start bg-card hover:bg-ink hover:text-background`}>
            See the demo app <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
        <AgentPrompt />
      </section>

      <section aria-label="What Aspire provides" className="mt-12 grid gap-6 md:grid-cols-3">
        {PILLARS.map((p) => (
          <Window key={p.title} title={p.tab} bodyClassName="flex flex-col gap-3 p-4">
            <h2 className="font-display text-lg">{p.title}</h2>
            <p className="text-sm text-pretty text-muted-foreground">{p.body}</p>
            <Link href={p.href} className={`${btn} mt-auto h-10 self-start bg-card hover:bg-ink hover:text-background`}>
              {p.cta} <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </Window>
        ))}
      </section>

      <Window title="~/how-a-quote-works" className="mt-12">
        <ol className="grid sm:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="grid grid-cols-[2rem_1fr] gap-3 border-ink p-4 not-last:border-b not-last:border-dashed sm:not-last:border-r sm:not-last:border-b-0">
              <span className="num grid size-7 place-items-center rounded-full border border-ink font-mono text-xs">{i + 1}</span>
              <div>
                <h3 className="font-display text-base">{s.title}</h3>
                <p className="mt-1 text-sm text-pretty text-muted-foreground">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="border-t border-ink px-4 py-3 text-sm text-muted-foreground">
          Built on it: <Link href="/earn" className="text-foreground underline underline-offset-4 hover:no-underline">Earn</Link>, selling SOL puts and calls to the devnet pool.
          Only a vanilla the requester sells executes on-chain; structures are quote and risk only.
        </p>
      </Window>
    </div>
  );
}
