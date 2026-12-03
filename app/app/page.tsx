import Link from "next/link";
import { BookOpen, ChartLine, Code2 } from "lucide-react";
import { Wordmark } from "@/components/site/wordmark";
import { StrikePicker } from "@/components/landing/strike-picker";

const ICONS = [
  { href: "/hedge", label: "Live hedge", Icon: ChartLine },
  { href: "/rfq#api", label: "API", Icon: Code2 },
  { href: "/infra", label: "How it works", Icon: BookOpen },
];

const pill = "inline-flex h-12 items-center rounded-full border border-ink px-6 font-mono text-sm transition-colors duration-100 ease-in-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:translate-y-px";

export default function Landing() {
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center justify-between px-5 py-4 sm:px-8">
        <Link href="/" aria-label="Aspire home" className="rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"><Wordmark /></Link>
        <nav aria-label="Links" className="flex gap-2">
          {ICONS.map(({ href, label, Icon }) => (
            <Link key={href} href={href} aria-label={label} title={label}
              className="grid size-10 place-items-center rounded-full border border-ink bg-card transition-colors duration-100 hover:bg-foreground hover:text-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <Icon className="size-4" aria-hidden />
            </Link>
          ))}
        </nav>
      </header>

      <section className="flex flex-1 flex-col items-center justify-center gap-7 px-5 pb-8 text-center">
        <div className="grid gap-4">
          <h1 className="font-display text-5xl leading-[1.02] text-balance sm:text-6xl">
            {["Options", "liquidity", "for"].map((w, n) => <span key={w} className="blur-in mr-[0.22em]" style={{ animationDelay: `${n * 90}ms` }}>{w}</span>)}
            <br />
            <span className="blur-in" style={{ animationDelay: "270ms" }}>Solana.</span>
          </h1>
          <p className="blur-in mx-auto max-w-md text-sm text-muted-foreground sm:text-base" style={{ animationDelay: "420ms" }}>
            One call to price, take and delta-hedge SOL options. A market-maker pool, hedged on Phoenix.
          </p>
        </div>

        <div className="relative grid place-items-center">
          <div aria-hidden className="pointer-events-none absolute size-[560px] max-w-[120vw] rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--chart-1)_30%,transparent),transparent)]" />
          <div className="relative"><StrikePicker /></div>
        </div>

        <div className="flex flex-wrap justify-center gap-2 rounded-full border border-ink bg-card p-1.5">
          <Link href="/infra" className={`${pill} bg-foreground text-background hover:bg-background hover:text-foreground`}>Build on Aspire</Link>
          <Link href="/trade" className={`${pill} bg-card hover:bg-foreground hover:text-background`}>Open the app</Link>
        </div>
      </section>

      <footer className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-5 pb-6 font-mono text-xs text-muted-foreground">
        <span>© 2026 Aspire</span><span aria-hidden>·</span>
        <span>v1: SOL options on devnet</span><span aria-hidden>·</span>
        <span>hedge simulated at Phoenix prices</span>
      </footer>
    </div>
  );
}
