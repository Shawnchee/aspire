"use client";

import type { ReactNode } from "react";
import { EmptyState } from "@/components/site/bits";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usd } from "@/lib/format";
import { cn } from "@/lib/utils";
import { price, signedUsd, sol, timeShort } from "./fmt";
import { LineChart } from "./line-chart";
import { QuoteWidget } from "./quote-widget";
import { FillsTable, LegsTable, Panel, PnlTable } from "./tables";
import type { HedgeStatus, HistoryPoint, Risk } from "./types";
import { useAspire } from "./use-aspire";

function StatCell({ label, value, sub, valueClass }: { label: string; value: ReactNode; sub?: ReactNode; valueClass?: string }) {
  return (
    <div className="flex flex-col gap-1 bg-card p-4">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className={cn("num text-lg font-semibold tracking-tight", valueClass)}>{value}</dd>
      {sub && <dd className="text-xs text-muted-foreground">{sub}</dd>}
    </div>
  );
}

function Stats({ status, risk }: { status: HedgeStatus | null; risk: Risk | null }) {
  const poolDelta = risk?.deltaSol ?? status?.poolDeltaSol ?? null;
  const poolUsd = risk?.deltaUsd ?? (poolDelta != null && status?.mark ? poolDelta * status.mark : null);
  const pos = status?.position;
  const mark = status?.mark ?? null;
  const net = status?.netDeltaSol ?? null;
  const funding = status?.fundingRateAnnual;
  const keeper = !status
    ? { label: "Unknown", cls: "text-muted-foreground", sub: "no status from the hedge service" }
    : status.killSwitch
      ? { label: "Kill switch on", cls: "text-destructive", sub: status.haltReason ?? "hedge flattened, no new trades" }
      : status.halted
        ? { label: "Halted", cls: "text-destructive", sub: status.haltReason ?? "no reason given" }
        : { label: "Running", cls: "text-positive", sub: `rebalances outside ±${status.config.bandSol} SOL` };
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-3 lg:grid-cols-5">
      <StatCell label="Pool delta" value={sol(poolDelta)} sub={poolUsd != null ? `≈ ${signedUsd(poolUsd)}` : undefined} />
      <StatCell
        label="Hedge position (SOL-PERP)"
        value={sol(pos?.sizeSol)}
        sub={pos ? (pos.sizeSol === 0 ? "flat" : `entry ${price(pos.entryPrice)} · ${usd(Math.abs(pos.notionalUsd))}`) : undefined}
      />
      <StatCell label="Net delta" value={sol(net)} sub={net != null && mark ? `≈ ${signedUsd(net * mark)}` : undefined} />
      <StatCell
        label="Phoenix mark"
        value={price(mark)}
        sub={funding != null && Number.isFinite(funding) ? `funding ${(funding * 100).toFixed(2)}%/yr (annualised)` : undefined}
      />
      <StatCell label="Keeper" value={keeper.label} valueClass={keeper.cls} sub={keeper.sub} />
    </dl>
  );
}

function Charts({ history }: { history: HistoryPoint[] | null }) {
  if (!history) return <Skeleton className="h-64 w-full rounded-2xl" />;
  if (history.length < 2)
    return (
      <Panel id="charts-h" title="Delta and P&L over time">
        <p className="text-[13px] text-muted-foreground">Not enough history yet. Points are recorded about once a minute while the keeper runs.</p>
      </Panel>
    );
  const ts = history.map((p) => p.ts);
  const solFmt = (n: number) => sol(n, 3);
  return (
    <Panel id="charts-h" title="Delta and P&L over time">
      <div className="grid gap-6 lg:grid-cols-2">
        <LineChart
          title="Delta (SOL)"
          ts={ts}
          yFormat={solFmt}
          series={[
            { label: "Pool", color: "var(--chart-2)", values: history.map((p) => p.poolDeltaSol), format: solFmt },
            { label: "Hedge", color: "var(--chart-3)", values: history.map((p) => p.hedgeSol), format: solFmt, dashed: true },
            { label: "Net", color: "var(--chart-1)", values: history.map((p) => p.netDeltaSol), format: solFmt },
          ]}
        />
        <LineChart
          title="P&L (USD)"
          ts={ts}
          yFormat={signedUsd}
          series={[
            { label: "Unhedged", color: "var(--chart-2)", values: history.map((p) => p.unhedgedPnlUsd), format: signedUsd, dashed: true },
            { label: "Hedged", color: "var(--chart-1)", values: history.map((p) => p.hedgedPnlUsd), format: signedUsd },
          ]}
        />
      </div>
    </Panel>
  );
}

export function HedgeDashboard() {
  const a = useAspire(5000);
  const nothing = !a.status && !a.risk && !a.fills && !a.history && !a.summary;

  if (a.loading && nothing)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="Loading hedge data">
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
        <Skeleton className="h-48 w-full rounded-2xl" />
      </div>
    );

  if (nothing)
    return (
      <EmptyState
        title="Hedge service is unreachable"
        action={
          <Button variant="outline" onClick={a.reload}>
            Try again
          </Button>
        }
      >
        The Aspire worker didn&apos;t answer ({a.error ?? "no response"}). Nothing is wrong with your funds; this page only reads data. It retries every 5 seconds.
      </EmptyState>
    );

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground" aria-live="polite">
        <span>
          {a.lastOk ? `Updated ${timeShort(a.lastOk)} · refreshes every 5 s` : "Waiting for a full update…"}
          {a.status?.config.dryRun && " · dry run"}
        </span>
        {a.error && <span className="text-warning">Some data is stale: {a.error}</span>}
      </div>

      <Stats status={a.status} risk={a.risk} />

      {a.summary?.text && (
        <section aria-labelledby="summary-h" className="grid gap-1.5 rounded-2xl border border-border bg-card p-4 sm:p-5">
          <h2 id="summary-h" className="text-sm font-semibold">
            In plain English
          </h2>
          <p className="text-[13px] leading-relaxed text-pretty whitespace-pre-line">{a.summary.text}</p>
        </section>
      )}

      <Charts history={a.history} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid content-start gap-4">
          {a.status ? <PnlTable pnl={a.status.pnl} /> : <Skeleton className="h-64 w-full rounded-2xl" />}
          {a.fills ? <FillsTable fills={a.fills} /> : <Skeleton className="h-40 w-full rounded-2xl" />}
          {a.risk ? <LegsTable legs={a.risk.legs} warnings={a.risk.warnings} /> : <Skeleton className="h-40 w-full rounded-2xl" />}
        </div>
        <div className="grid content-start gap-4">
          <QuoteWidget spot={a.risk?.spot ?? a.status?.oracle ?? null} />
        </div>
      </div>
    </div>
  );
}
