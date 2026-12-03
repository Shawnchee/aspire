import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { LiveStats } from "@/components/landing/live-stats";
import { Window } from "@/components/site/bits";

const PILLARS = [
  {
    tab: "~/rfq",
    title: "RFQ for option structures",
    body: "Vanillas, spreads, butterflies, condors and iron condors on SOL. Firm 30-second quotes with every leg priced from Deribit, OKX, Bybit and Binance implied vols.",
    href: "/rfq",
    cta: "Request a quote",
  },
  {
    tab: "~/hedge",
    title: "Delta hedge on Phoenix",
    body: "The options pool's SOL exposure is offset with SOL-PERP at Phoenix's live mark. Band rebalancing, a $100 notional cap and a kill switch. Hedged vs unhedged P&L on one page.",
    href: "/hedge",
    cta: "See the hedge",
  },
  {
    tab: "~/api",
    title: "API, SDK and MCP",
    body: "The same quote is one HTTP call, one SDK method or one MCP tool. Any app, bot or AI agent can price and request structures without building an options desk.",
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
  { title: "Request", body: "An app or agent asks for a structure: legs, expiry, size, buy or sell." },
  { title: "Price", body: "Each leg is priced from four venues' vols; Aspire quotes bid/ask around fair." },
  { title: "Hedge", body: "Aspire's delta change is sized in Phoenix SOL-PERP lots and rebalanced in a band." },
];

const btn = "inline-flex h-11 items-center gap-2 rounded-lg border border-ink px-5 font-mono text-sm transition-colors duration-100 ease-in-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:translate-y-px";

export default function Home() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <section className="grid gap-8 lg:grid-cols-[1.1fr_1fr] lg:items-start">
        <div className="flex flex-col gap-4">
          <p className="self-start rounded border border-ink bg-[#fff0c2] px-2 py-0.5 font-mono text-xs text-black">
            options: solana devnet · hedge: simulated at phoenix mainnet prices
          </p>
          <h1 className="title-box font-display text-[34px] leading-[1.05] text-balance sm:text-5xl lg:text-[56px]">
            Options infrastructure for Solana.
          </h1>
          <p className="max-w-xl rounded-lg border border-ink/15 bg-card/90 px-4 py-3 text-sm text-pretty text-muted-foreground sm:text-[15px]">
            Firm quotes on SOL spreads, butterflies and condors, delta-hedged with SOL-PERP on Phoenix. One API, SDK and MCP tool for any app or agent.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/rfq" className={`${btn} bg-ink text-background hover:bg-ink/80`}>
              Request a quote <ArrowRight className="size-4" aria-hidden />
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
          Built on it: <Link href="/earn" className="text-foreground underline underline-offset-4 hover:no-underline">Earn</Link>, where users sell SOL puts and calls to Aspire&apos;s
          options pool on devnet. Only a vanilla the requester sells executes on-chain today; structures are quote and risk only.
        </p>
      </Window>
    </div>
  );
}
