"use client";

import type { ReactNode } from "react";
import { ExplorerLink } from "@/components/site/bits";
import { Badge } from "@/components/ui/badge";
import { pct, usd } from "@/lib/format";
import { cn } from "@/lib/utils";
import { dateTimeShort, price, signedUsd, sol, tone } from "./fmt";
import type { Fill, HedgePnl, RiskLeg } from "./types";

function Panel({ id, title, hint, children }: { id: string; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid content-start gap-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className="text-sm font-semibold">
          {title}
        </h2>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

export { Panel };

export function PnlTable({ pnl }: { pnl: HedgePnl }) {
  const rows: { label: string; value: number; sub?: string; strong?: boolean; plain?: boolean }[] = [
    { label: "Pool price P&L (unhedged)", value: pnl.poolPricePnlUsd, sub: "pool delta × SOL price moves", strong: true },
    { label: "Hedge price P&L", value: pnl.hedgePricePnlUsd, sub: "perp at mark, realised + unrealised" },
    { label: "Funding", value: pnl.fundingUsd, sub: "+ received / − paid" },
    { label: "Fees", value: pnl.feesUsd, sub: "simulated taker fees" },
    { label: "Hedge total", value: pnl.hedgePnlUsd, sub: "price + funding + fees", strong: true },
    { label: "Hedged total", value: pnl.hedgedPnlUsd, sub: "unhedged + hedge total", strong: true },
    { label: "Premium paid", value: pnl.premiumPaidUsd, sub: "on rounds the pool holds (on-chain), shown separately", plain: true },
  ];
  const diff = pnl.hedgedPnlUsd - pnl.unhedgedPnlUsd;
  return (
    <Panel id="pnl-h" title="P&L breakdown" hint="since the keeper started">
      <table className="data-table">
        <caption className="sr-only">Profit and loss breakdown in US dollars</caption>
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col" className="text-right">
              USD
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row" className={cn("font-normal", r.strong && "font-semibold")}>
                {r.label}
                {r.sub && <span className="block text-xs font-normal text-muted-foreground">{r.sub}</span>}
              </th>
              <td className={cn("num text-right", r.strong && "font-semibold", !r.plain && tone(r.value))}>{r.plain ? usd(r.value) : signedUsd(r.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={cn("text-[13px]", diff < 0 ? "text-destructive" : "text-muted-foreground")}>
        {Math.abs(diff) < 0.005
          ? "Hedged and unhedged P&L are about the same so far."
          : diff < 0
            ? `Hedging has cost ${usd(-diff)} versus not hedging so far (hedged ${signedUsd(pnl.hedgedPnlUsd)} vs unhedged ${signedUsd(pnl.unhedgedPnlUsd)}).`
            : `Hedging has saved ${usd(diff)} versus not hedging so far.`}
      </p>
    </Panel>
  );
}

export function FillsTable({ fills }: { fills: Fill[] }) {
  const rows = [...fills].sort((a, b) => b.ts - a.ts);
  return (
    <Panel id="fills-h" title="Hedge fills" hint="simulated at Phoenix mainnet prices; no transactions">
      {rows.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No fills yet. The keeper trades when net delta drifts outside its band.</p>
      ) : (
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="data-table min-w-[40rem]">
            <caption className="sr-only">Simulated hedge fills, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Side</th>
                <th scope="col" className="text-right">
                  Size
                </th>
                <th scope="col" className="text-right">
                  Price
                </th>
                <th scope="col" className="text-right">
                  Fee
                </th>
                <th scope="col">Reason</th>
                <th scope="col">
                  <span className="sr-only">Mode</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id}>
                  <td className="num whitespace-nowrap">{dateTimeShort(f.ts)}</td>
                  <td className={cn("font-medium capitalize", f.side === "buy" ? "text-positive" : "text-destructive")}>{f.side}</td>
                  <td className="num text-right">{Math.abs(f.sizeSol).toLocaleString("en-US", { maximumFractionDigits: 4 })} SOL</td>
                  <td className="num text-right">{price(f.price)}</td>
                  <td className="num text-right">{usd(f.feeUsd)}</td>
                  <td className="text-muted-foreground">{f.reason.replace(/_/g, " ")}</td>
                  <td>
                    <Badge variant="secondary">{f.simulated ? "Simulated" : "Live"}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

const isPubkey = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

export function LegsTable({ legs, warnings }: { legs: RiskLeg[]; warnings: string[] }) {
  return (
    <Panel id="legs-h" title="Risk legs" hint="live option rounds held by the pool (Solana devnet)">
      {legs.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No live option legs. Pool delta comes from the SOL it holds.</p>
      ) : (
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="data-table min-w-[44rem]">
            <caption className="sr-only">Option legs contributing to pool delta</caption>
            <thead>
              <tr>
                <th scope="col">Round</th>
                <th scope="col">Kind</th>
                <th scope="col" className="text-right">
                  Strike
                </th>
                <th scope="col" className="text-right">
                  Size
                </th>
                <th scope="col">Expiry</th>
                <th scope="col" className="text-right">
                  IV
                </th>
                <th scope="col" className="text-right">
                  Option Δ
                </th>
                <th scope="col" className="text-right">
                  Delta
                </th>
              </tr>
            </thead>
            <tbody>
              {legs.map((l) => (
                <tr key={`${l.round}-${l.kind}`}>
                  <td>{isPubkey(l.round) ? <ExplorerLink address={l.round} /> : <span className="font-mono text-xs">{l.round}</span>}</td>
                  <td className="capitalize">{l.kind}</td>
                  <td className="num text-right">{price(l.strikeUsd)}</td>
                  <td className="num text-right">{l.sizeSol.toLocaleString("en-US", { maximumFractionDigits: 4 })} SOL</td>
                  <td className="num whitespace-nowrap">{dateTimeShort(l.expiry * 1000)}</td>
                  <td className="num text-right">{l.iv == null ? "—" : pct(l.iv, 0)}</td>
                  <td className="num text-right">{l.optionDelta.toFixed(2)}</td>
                  <td className="num text-right">{sol(l.deltaSol)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {warnings.length > 0 && (
        <ul className="grid list-disc gap-1 rounded-xl border border-warning/40 bg-warning-soft p-3 pl-7 text-[13px] text-warning-foreground">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
