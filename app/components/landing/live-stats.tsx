"use client";

import { useEffect, useState } from "react";
import { Window } from "@/components/site/bits";

type Status = { mark: number; poolDeltaSol: number; netDeltaSol: number; halted: boolean; position: { sizeSol: number } };

/** Live numbers from the worker's hedge keeper. Shows nothing rather than fake values when the worker is offline. */
export function LiveStats() {
  const [s, setS] = useState<Status | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      const r = await fetch("/api/aspire/hedge/status", { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (live && r && typeof r.mark === "number") setS(r);
    };
    load();
    const t = setInterval(() => !document.hidden && load(), 5000);
    return () => { live = false; clearInterval(t); };
  }, []);
  if (!s) return null;
  const f = (v: number, d = 3) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}`;
  const items = [
    { k: "SOL-PERP mark (Phoenix)", v: `$${s.mark.toFixed(2)}` },
    { k: "Pool delta", v: `${f(s.poolDeltaSol)} SOL` },
    { k: "Hedge", v: `${f(s.position.sizeSol, 2)} SOL` },
    { k: "Net delta", v: `${f(s.netDeltaSol)} SOL` },
  ];
  return (
    <Window title="~/hedge-keeper" tone={s.halted ? "warn" : undefined} className="mt-4 max-w-xl">
    <dl className="grid grid-cols-2 gap-px border-b border-dashed border-ink bg-ink/20 sm:grid-cols-4" aria-live="polite">
      {items.map((i) => (
        <div key={i.k} className="bg-card px-3 py-2.5">
          <dt className="text-[11px] text-muted-foreground">{i.k}</dt>
          <dd className="num mt-0.5 text-sm font-medium">{i.v}</dd>
        </div>
      ))}
    </dl>
    <p className="px-3 py-2 text-[11px] text-muted-foreground">Live from the hedge keeper{s.halted ? " · halted" : ""}. Hedge simulated at Phoenix prices.</p>
    </Window>
  );
}
