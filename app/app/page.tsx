import Link from "next/link";
import { ArrowRight, Bot, Layers, ShieldCheck } from "lucide-react";
import { LiveStats } from "@/components/landing/live-stats";

const PILLARS = [
  {
    icon: Layers,
    title: "RFQ for option structures",
    body: "Vanillas, spreads, butterflies, condors and iron condors on SOL. Firm 30-second quotes with every leg priced from Deribit, OKX, Bybit and Binance implied vols.",
    href: "/rfq",
    cta: "Request a quote",
  },
  {
    icon: ShieldCheck,
    title: "Delta hedge on Phoenix",
    body: "The options pool's SOL exposure is offset with SOL-PERP at Phoenix's live mark. Band rebalancing, a $100 notional cap and a kill switch. Hedged vs unhedged P&L on one page.",
    href: "/hedge",
    cta: "See the hedge",
  },
  {
    icon: Bot,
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

export default function Home() {
  return (
    <>
      <section className="mx-auto grid max-w-6xl gap-10 px-4 pt-12 pb-12 sm:px-6 lg:grid-cols-[1.15fr_1fr] lg:items-center lg:pt-20 lg:pb-16">
        <div>
          <p className="mb-4 inline-flex rounded-full border border-warning/40 bg-warning-soft px-2.5 py-0.5 text-xs font-medium text-warning-foreground">
            Options: Solana devnet · Hedge: simulated at Phoenix mainnet prices
          </p>
          <h1 className="font-display text-[40px] leading-[1.02] tracking-[-0.035em] text-balance sm:text-6xl lg:text-[60px]">
            Options infrastructure for Solana.
          </h1>
          <p className="mt-5 max-w-xl text-base text-pretty text-muted-foreground sm:text-lg">
            Firm quotes on SOL spreads, butterflies and condors, delta-hedged with SOL-PERP on Phoenix. One API, SDK and MCP tool for any app or agent.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/rfq"
              className="inline-flex h-12 items-center gap-2 rounded-xl bg-primary px-6 font-semibold text-primary-foreground transition-[background-color,transform] duration-150 hover:bg-primary/85 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:translate-y-px"
            >
              Request a quote <ArrowRight className="size-4" aria-hidden />
            </Link>
            <Link
              href="/hedge"
              className="inline-flex h-12 items-center rounded-xl bg-secondary px-6 font-medium transition-colors duration-150 hover:bg-secondary/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              See the hedge
            </Link>
          </div>
          <LiveStats />
        </div>
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
            <span className="text-xs font-medium text-muted-foreground">@aspire/sdk</span>
            <span className="text-[11px] text-muted-foreground">also: REST · MCP request_rfq</span>
          </div>
          <pre className="overflow-x-auto bg-muted/30 p-4 font-mono text-[12px] leading-relaxed whitespace-pre"><code>{SNIPPET}</code></pre>
        </div>
      </section>

      <section aria-label="What Aspire provides" className="border-y border-border bg-card">
        <ul className="mx-auto grid max-w-6xl gap-6 px-4 py-10 sm:px-6 md:grid-cols-3">
          {PILLARS.map((p) => (
            <li key={p.title} className="flex flex-col gap-3">
              <span className="grid size-9 place-items-center rounded-xl bg-accent text-accent-foreground">
                <p.icon className="size-4" aria-hidden />
              </span>
              <h2 className="text-base font-semibold tracking-tight">{p.title}</h2>
              <p className="text-sm text-pretty text-muted-foreground">{p.body}</p>
              <Link href={p.href} className="mt-auto inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                {p.cta} <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="how-h" className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <h2 id="how-h" className="text-sm font-semibold">How a quote works</h2>
        <ol className="mt-4 grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="grid grid-cols-[2rem_1fr] gap-3 bg-card p-4">
              <span className="num grid size-7 place-items-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">{i + 1}</span>
              <div>
                <h3 className="text-sm font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm text-pretty text-muted-foreground">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-6 text-sm text-muted-foreground">
          Built on it: <Link href="/earn" className="font-medium text-foreground underline-offset-4 hover:underline">Earn</Link>, where users sell SOL puts and calls to Aspire&apos;s
          options pool on devnet. Only a vanilla the requester sells executes on-chain today; structures are quote and risk only.
        </p>
      </section>
    </>
  );
}
