"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

const STEPS = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
const ROW = 44;

/** Hero card: live SOL mark from the hedge keeper (Phoenix), strikes around it, the highlight walks up and down. */
export function StrikePicker() {
  const [spot, setSpot] = useState<number | null>(null);
  const [i, setI] = useState(5);

  useEffect(() => {
    let live = true;
    const load = async () => {
      const r = await fetch("/api/aspire/hedge/status", { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (live && r?.mark) setSpot(r.mark);
    };
    load();
    const t = setInterval(load, 15_000);
    return () => { live = false; clearInterval(t); };
  }, []);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const seq = [5, 6, 7, 6, 5, 4, 3, 2, 3, 4];
    let n = 0;
    const t = setInterval(() => { n = (n + 1) % seq.length; setI(seq[n]); }, 1600);
    return () => clearInterval(t);
  }, []);

  const base = spot ? Math.round(spot) : null;
  const strikes = STEPS.map((s) => (base === null ? null : base + s * 2));

  return (
    <div className="win w-[min(340px,86vw)]">
      <div className="win-tab"><span className="win-dot" />~/quote</div>
      <div className="win-bar" />
      <div className="win-body grid gap-4 p-5">
        <div className="text-center">
          <p className="font-display text-lg leading-tight">Where will SOL be on Friday?</p>
          <p className="mt-1 text-xs text-muted-foreground">
            SOL is at <span className="num font-medium text-foreground">{spot ? `$${spot.toFixed(2)}` : "…"}</span> <span>(Phoenix)</span>
          </p>
        </div>

        <div className="relative h-[176px] overflow-hidden [mask-image:linear-gradient(transparent,black_30%,black_70%,transparent)]">
          <div
            className="absolute inset-x-0 transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            style={{ transform: `translateY(${88 - ROW / 2 - i * ROW}px)` }}
          >
            {strikes.map((k, j) => {
              const on = j === i;
              const pct = spot && k ? ((k / spot - 1) * 100) : null;
              return (
                <div key={j} className="flex h-[44px] items-center justify-center">
                  <div className={on ? "grid w-44 justify-items-center rounded-lg border border-ink bg-[var(--chart-1)] py-1 text-white transition-colors duration-300" : "grid justify-items-center text-muted-foreground transition-colors duration-300"}>
                    <span className="num text-base font-medium">{k ? `$${k}` : "—"}</span>
                    {on && <span className="num text-[11px] opacity-90">{pct === null ? "" : `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <Link href="/rfq" className="inline-flex h-10 items-center justify-center rounded-lg border border-ink bg-foreground font-mono text-sm text-background transition-colors duration-100 hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          Get a quote
        </Link>
      </div>
    </div>
  );
}
