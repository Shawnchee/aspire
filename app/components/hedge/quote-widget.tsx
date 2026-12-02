"use client";

import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { pct, usd } from "@/lib/format";
import { cn } from "@/lib/utils";
import { sol } from "./fmt";
import { Panel } from "./tables";
import type { Quote } from "./types";

type State = { kind: "idle" } | { kind: "loading" } | { kind: "error"; msg: string } | { kind: "ok"; q: Quote };

/** Asks the worker what the pool would pay to take an option now, and how much delta it would add. */
export function QuoteWidget({ spot }: { spot: number | null }) {
  const id = useId();
  const [side, setSide] = useState<"put" | "call">("put");
  const [strike, setStrike] = useState("");
  const [size, setSize] = useState("0.5");
  const [hours, setHours] = useState("24");
  const [state, setState] = useState<State>({ kind: "idle" });

  const strikePlaceholder = spot ? String(Math.round(spot)) : "70";

  async function submit(e: FormEvent) {
    e.preventDefault();
    const k = Number(strike || strikePlaceholder);
    const s = Number(size);
    const h = Number(hours);
    if (!(k > 0) || !(s > 0) || !(h > 0)) {
      setState({ kind: "error", msg: "Strike, size and expiry must all be positive numbers." });
      return;
    }
    const expiry = Math.floor(Date.now() / 1000 + h * 3600);
    setState({ kind: "loading" });
    try {
      const qs = new URLSearchParams({ side, strike: String(k), size: String(s), expiry: String(expiry) });
      const res = await fetch(`/api/aspire/quote?${qs}`, { cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
      setState({ kind: "ok", q: body as Quote });
    } catch (err) {
      setState({ kind: "error", msg: err instanceof Error ? err.message : "Quote failed" });
    }
  }

  return (
    <Panel id={`${id}-h`} title="Quote an option" hint="what the pool would pay to buy it">
      <form onSubmit={submit} className="grid gap-3">
        <fieldset className="grid gap-1.5">
          <legend className="mb-1.5 text-xs font-medium text-muted-foreground">Side</legend>
          <div className="inline-flex w-fit rounded-full bg-muted p-0.5">
            {(["put", "call"] as const).map((v) => (
              <label
                key={v}
                className={cn(
                  "cursor-pointer rounded-full px-4 py-1.5 text-sm font-medium capitalize text-muted-foreground transition-colors duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                  side === v && "bg-secondary text-primary",
                )}
              >
                <input type="radio" name={`${id}-side`} value={v} checked={side === v} onChange={() => setSide(v)} className="sr-only" />
                {v}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-3 gap-2">
          <div className="grid gap-1">
            <label htmlFor={`${id}-k`} className="text-xs font-medium text-muted-foreground">
              Strike (USD)
            </label>
            <Input id={`${id}-k`} inputMode="decimal" value={strike} placeholder={strikePlaceholder} onChange={(e) => setStrike(e.target.value)} className="num" />
          </div>
          <div className="grid gap-1">
            <label htmlFor={`${id}-s`} className="text-xs font-medium text-muted-foreground">
              Size (SOL)
            </label>
            <Input id={`${id}-s`} inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} className="num" />
          </div>
          <div className="grid gap-1">
            <label htmlFor={`${id}-e`} className="text-xs font-medium text-muted-foreground">
              Expiry (hours)
            </label>
            <Input id={`${id}-e`} inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} className="num" />
          </div>
        </div>
        <Button type="submit" disabled={state.kind === "loading"} className="h-10 rounded-xl">
          {state.kind === "loading" ? "Quoting…" : "Get quote"}
        </Button>
      </form>
      <div aria-live="polite" className="min-h-0">
        {state.kind === "error" && <p className="text-[13px] text-destructive">Couldn&apos;t get a quote: {state.msg}</p>}
        {state.kind === "ok" && <QuoteResult q={state.q} />}
      </div>
    </Panel>
  );
}

function QuoteResult({ q }: { q: Quote }) {
  return (
    <div className="grid gap-2 rounded-xl bg-secondary/60 p-3 text-[13px]">
      <p className={cn("font-semibold", q.accepted ? "text-positive" : "text-destructive")}>{q.accepted ? "Pool would take it" : "Pool would decline"}</p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
        <dt className="text-muted-foreground">Premium pool pays</dt>
        <dd className="num text-right font-semibold">
          {usd(q.premiumUsd)}
          {q.capped && <span className="block text-[11px] font-normal text-muted-foreground">capped at {usd(q.capUsd)}</span>}
        </dd>
        <dt className="text-muted-foreground">Fair value</dt>
        <dd className="num text-right">{usd(q.fairPremiumUsd)}</dd>
        <dt className="text-muted-foreground">Pool delta added</dt>
        <dd className="num text-right">{sol(q.poolDeltaChangeSol)}</dd>
        <dt className="text-muted-foreground">Hedge change</dt>
        <dd className="num text-right">{sol(q.hedgeChangeSol)}</dd>
        <dt className="text-muted-foreground">Spot · IV</dt>
        <dd className="num text-right">
          {usd(q.spot)} · {q.iv == null ? "—" : pct(q.iv, 0)}
        </dd>
      </dl>
      {q.reasons.length > 0 && (
        <ul className="list-disc pl-5 text-muted-foreground">
          {q.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
