"use client";

import { useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { pct, usd } from "@/lib/format";
import { cn } from "@/lib/utils";
import { sol } from "@/components/hedge/fmt";
import { PayoffChart } from "./payoff-chart";
import { DevPanel } from "./dev-panel";
import { STRUCTURES, expiryChoices, legsFor, sentence, strikesFor, type Direction, type OptKind, type RfqAccept, type RfqQuote, type Structure } from "./model";

type QState = { kind: "idle" } | { kind: "loading" } | { kind: "error"; msg: string } | { kind: "ok"; q: RfqQuote };
type AccState = { kind: "idle" | "loading" } | { kind: "error"; msg: string } | { kind: "ok"; a: RfqAccept };

const WIDTHS = [1, 2, 4];

async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: body === undefined ? undefined : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new Error((j && typeof j === "object" && "error" in j && String(j.error)) || `HTTP ${res.status}`);
  return j as T;
}

function useSpot(pollMs = 5000) {
  const [spot, setSpot] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      const r = await fetch("/api/aspire/hedge/status", { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (live && r && typeof r.mark === "number") setSpot(r.mark);
    };
    load();
    const t = setInterval(() => !document.hidden && load(), pollMs);
    return () => { live = false; clearInterval(t); };
  }, [pollMs]);
  return spot;
}

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

/** Segmented control in the app's pill style. */
function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap rounded-full bg-muted p-0.5">
      {options.map((o) => (
        <button
          key={String(o.v)} type="button" role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)}
          className={cn("rounded-full px-3.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", value === o.v && "bg-background text-foreground shadow-sm")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Section({ title, right, children, className }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("border-t border-border", className)}>
      <div className="flex items-center justify-between bg-muted/40 px-4 py-2 sm:px-6">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
        {right}
      </div>
      <div className="px-4 py-4 sm:px-6">{children}</div>
    </section>
  );
}

export function RfqTerminal() {
  const spot = useSpot();
  const now = useNow();
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const pendingAccept = useRef<string | null>(null);
  const [structure, setStructure] = useState<Structure>("butterfly");
  const [type, setType] = useState<OptKind>("call");
  const [direction, setDirection] = useState<Direction>("buy");
  const [expiries] = useState(() => expiryChoices(Date.now()));
  // Default to the first Friday at least 2.5 days out: short expiries are often listed by only one venue, and the pricer needs two.
  const [expiry, setExpiry] = useState(() => (expiries.find((e) => new Date(e.expiry * 1000).getUTCDay() === 5 && e.expiry * 1000 - Date.now() >= 2.5 * 86_400_000) ?? expiries[expiries.length - 1]).expiry);
  // Open on the expiry with the most takeable quotes right now (the worker's /board/best), unless the user already picked one.
  const picked = useRef(false);
  useEffect(() => {
    let live = true;
    fetch("/api/aspire/board/best?size=0.5", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (live && !picked.current && b && typeof b.expiry === "number" && !b.fallback) setExpiry(b.expiry); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  const [centreOff, setCentreOff] = useState(0); // $ offset from ATM
  const [width, setWidth] = useState(2);
  const [size, setSize] = useState("0.5");
  // Each state remembers which request / quote it belongs to; a changed request simply hides the old quote.
  const [qs, setQ] = useState<{ key: string; s: QState }>({ key: "", s: { kind: "idle" } });
  const [accs, setAcc] = useState<{ id: string; s: AccState }>({ id: "", s: { kind: "idle" } });

  const atm = spot ? Math.round(spot) : null;
  const centre = atm === null ? null : atm + centreOff;
  const strikes = centre === null ? null : strikesFor(structure, type, centre, width);
  const sizeN = Number(size);
  const expiryLabel = expiries.find((e) => e.expiry === expiry)?.label ?? "";
  const request = strikes && sizeN > 0 ? { structure, ...(structure === "iron_condor" ? {} : { type }), strikes, expiry, size: sizeN, direction } : null;
  const previewLegs = strikes ? legsFor(structure, type, strikes, direction) : [];

  const reqKey = JSON.stringify(request);
  const q: QState = qs.key === reqKey ? qs.s : { kind: "idle" };

  async function requestQuote() {
    if (!request) return;
    const key = reqKey;
    setQ({ key, s: { kind: "loading" } });
    try { setQ({ key, s: { kind: "ok", q: await postJson<RfqQuote>("/api/aspire/rfq", request) } }); }
    catch (e) { setQ({ key, s: { kind: "error", msg: e instanceof Error ? e.message : "quote failed" } }); }
  }

  // Accept needs a wallet: without one, open the wallet modal and accept once it connects (if the quote is still firm).
  function accept(id: string) {
    if (!publicKey) { pendingAccept.current = id; setVisible(true); return; }
    void doAccept(id);
  }

  async function doAccept(id: string) {
    setAcc({ id, s: { kind: "loading" } });
    try { setAcc({ id, s: { kind: "ok", a: await postJson<RfqAccept>(`/api/aspire/rfq/${id}/accept`) } }); }
    catch (e) { setAcc({ id, s: { kind: "error", msg: e instanceof Error ? e.message : "accept failed" } }); }
  }

  const quote = q.kind === "ok" ? q.q : null;
  const acc: AccState = quote && accs.id === quote.id ? accs.s : { kind: "idle" };
  const secsLeft = quote ? Math.max(0, Math.ceil((quote.expiresAt - now) / 1000)) : 0;
  const expired = quote ? secsLeft === 0 && acc.kind !== "ok" : false;
  useEffect(() => {
    const id = pendingAccept.current;
    if (!publicKey || !id) return;
    pendingAccept.current = null;
    if (quote && quote.id === id && quote.expiresAt > Date.now()) void doAccept(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicKey]);
  const centreChips = atm === null ? [] : [-3, -2, -1, 0, 1, 2, 3].map((o) => ({ o, k: atm + o }));

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="overflow-hidden rounded-lg border border-ink bg-card shadow-sm">
        {/* Selector bar */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border px-4 py-3 sm:px-6">
          <span className="flex items-center gap-2 text-sm font-semibold"><span className="size-2 rounded-full bg-positive" aria-hidden />SOL</span>
          <Seg label="Direction" value={direction} onChange={setDirection} options={[{ v: "buy", label: "Buy" }, { v: "sell", label: "Sell" }]} />
          {structure !== "iron_condor" && <Seg label="Option type" value={type} onChange={setType} options={[{ v: "call", label: "SOL up (call)" }, { v: "put", label: "SOL down (put)" }]} />}
          <span className="ml-auto num text-sm text-muted-foreground">Spot <span className="font-semibold text-foreground">{spot ? `$${spot.toFixed(2)}` : "—"}</span> <span className="text-xs">Phoenix mark</span></span>
        </div>

        {/* Structure cards */}
        <div className="grid grid-cols-2 gap-2 px-4 pt-4 sm:grid-cols-5 sm:px-6">
          {STRUCTURES.map((s) => (
            <button
              key={s.id} type="button" onClick={() => setStructure(s.id)} aria-pressed={structure === s.id}
              className={cn("rounded-xl border px-3 py-2.5 text-left transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", structure === s.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50")}
            >
              <span className="block text-sm font-semibold">{s.label}</span>
              <span className="block text-[11px] leading-snug text-muted-foreground">{direction === "sell" ? s.sellBlurb : s.blurb}</span>
              <span className="mt-1 block text-[10px] uppercase tracking-wide text-muted-foreground/70">{s.term}</span>
            </button>
          ))}
        </div>

        <div className="grid gap-5 px-4 py-5 sm:px-6">
          <p className="text-center text-[15px] text-pretty">{strikes ? sentence(structure, type, direction, strikes, sizeN > 0 ? sizeN : 0, expiryLabel) : "Loading SOL price…"}</p>

          {/* Expiry chips */}
          <div className="grid gap-2">
            <span className="text-xs font-medium text-muted-foreground">Expiry</span>
            <div className="flex flex-wrap gap-2">
              {expiries.map((e) => (
                <button key={e.expiry} type="button" onClick={() => { picked.current = true; setExpiry(e.expiry); }} aria-pressed={expiry === e.expiry}
                  className={cn("num rounded-lg border px-3 py-1.5 text-sm transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", expiry === e.expiry ? "border-primary bg-primary/5 font-semibold" : "border-border hover:bg-muted/50")}>
                  {e.label}
                </button>
              ))}
            </div>
          </div>

          {/* Centre strike chips */}
          <div className="grid gap-2">
            <span className="text-xs font-medium text-muted-foreground">{structure === "vanilla" ? "SOL price it pays from (strike)" : structure === "vertical" ? "Starts paying at (strike)" : "Middle price (strike)"}</span>
            <div className="flex flex-wrap gap-2">
              {centreChips.map(({ o, k }) => (
                <button key={o} type="button" onClick={() => setCentreOff(o)} aria-pressed={centreOff === o}
                  className={cn("grid min-w-[72px] justify-items-center rounded-lg border px-3 py-1.5 transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", centreOff === o ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50")}>
                  <span className="text-[10px] text-muted-foreground">{o === 0 ? "now" : spot ? `${((k / spot - 1) * 100).toFixed(1)}%` : ""}</span>
                  <span className="num text-sm font-semibold">${k}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-5">
            {structure !== "vanilla" && (
              <div className="grid gap-2">
                <span className="text-xs font-medium text-muted-foreground">Width between prices</span>
                <Seg label="Width between prices" value={width} onChange={setWidth} options={WIDTHS.map((w) => ({ v: w, label: `$${w}` }))} />
              </div>
            )}
            <div className="grid gap-2">
              <label htmlFor="rfq-size" className="text-xs font-medium text-muted-foreground">Size (SOL)</label>
              <Input id="rfq-size" inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} className="num h-9 w-32" />
            </div>
            <div className="ml-auto flex flex-wrap gap-1.5 text-xs" aria-label="Legs">
              {previewLegs.map((l, i) => (
                <span key={i} className={cn("num rounded-full px-2.5 py-1 font-medium", l.qty > 0 ? "bg-positive/10 text-positive" : "bg-destructive/10 text-destructive")}>
                  {l.qty > 0 ? "+" : "−"}{Math.abs(l.qty)} {l.kind} ${l.strike}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Quote */}
        <Section
          title="Firm quote"
          right={quote && <span className={cn("num text-xs font-medium", expired ? "text-destructive" : "text-muted-foreground")}>{acc.kind === "ok" ? "accepted" : expired ? "expired" : `firm for ${secsLeft}s`}</span>}
        >
          {q.kind === "idle" && <p className="text-sm text-muted-foreground">Firm for 30 s: the worker honours it; not enforced on-chain.</p>}
          {q.kind === "loading" && <p className="text-sm text-muted-foreground">Pricing legs from venue vols…</p>}
          {q.kind === "error" && <p className="text-sm text-destructive" title={q.msg}>No quote: {friendlyRfqError(q.msg)}</p>}
          {quote && (
            <div className="grid gap-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="num font-display text-3xl leading-none">{quote.netPremiumUsd >= 0 ? usd(quote.netPremiumUsd) : usd(-quote.netPremiumUsd)}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{quote.netPremiumUsd >= 0 ? "you pay" : "you receive"} · fair {usd(Math.abs(quote.fairNetPremiumUsd))} · spread {usd(Math.abs(quote.netPremiumUsd - quote.fairNetPremiumUsd))}</p>
                </div>
                <table className="text-xs">
                  <tbody>
                    {quote.legs.map((l, i) => (
                      <tr key={i} className="num">
                        <td className={cn("pr-3 font-medium", l.side === "long" ? "text-positive" : "text-destructive")}>{l.side === "long" ? "+" : "−"}{Math.abs(l.qty)} {l.kind} ${l.strike}</td>
                        <td className="pr-3 text-right text-muted-foreground">IV {pct(l.iv, 1)}</td>
                        <td className="text-right">{l.side === "long" ? "pay" : "get"} {usd(l.premiumUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Section>

        {quote && (
          <Section title="At expiry">
            <PayoffChart legs={quote.legs} size={quote.request.size} netPremiumUsd={quote.netPremiumUsd} spot={quote.spot} breakevens={quote.breakevens} />
            <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
              <div className="rounded-xl bg-positive/8 p-3"><p className="text-xs text-muted-foreground">Max gain</p><p className="num font-semibold text-positive">{quote.maxGainUsd === null ? "Unbounded" : usd(quote.maxGainUsd)}</p></div>
              <div className="rounded-xl bg-destructive/8 p-3"><p className="text-xs text-muted-foreground">Max loss</p><p className="num font-semibold text-destructive">{quote.maxLossUsd === null ? "Unbounded" : usd(quote.maxLossUsd)}</p></div>
              <div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">Breakeven{quote.breakevens.length === 1 ? "" : "s"}</p><p className="num font-semibold">{quote.breakevens.map((b) => `$${b.toFixed(2)}`).join(" · ") || "—"}</p></div>
            </div>
          </Section>
        )}

        <div className="border-t border-border px-4 py-4 sm:px-6">
          {!quote || expired ? (
            <Button className="h-11 w-full rounded-xl" onClick={requestQuote} disabled={!request || q.kind === "loading"}>
              {q.kind === "loading" ? "Quoting…" : expired ? "Refresh quote" : "Request firm quote"}
            </Button>
          ) : quote.execution.onchain ? (
            <Button className="h-11 w-full rounded-xl" onClick={() => accept(quote.id)} disabled={acc.kind === "loading" || acc.kind === "ok"}>
              {acc.kind === "ok" ? "Accepted" : acc.kind === "loading" ? "Accepting…" : publicKey ? "Accept · execute on devnet" : "Connect wallet to accept"}
            </Button>
          ) : (
            <div className="grid gap-2">
              <Button className="h-11 w-full rounded-xl" variant="secondary" onClick={requestQuote}>Re-quote</Button>
              <p className="text-center text-xs text-muted-foreground">Quote and risk only. On-chain settlement covers single vanillas the requester sells.</p>
            </div>
          )}
          {acc.kind === "error" && <p className="mt-2 text-sm text-destructive">{acc.msg}</p>}
          {acc.kind === "ok" && (
            <p className="mt-2 text-sm text-pretty text-muted-foreground">
              Accepted. Next on devnet: a <b>{acc.a.next.plan.side}</b> plan at ${acc.a.next.plan.strike} for {acc.a.next.plan.size} SOL. {acc.a.next.note}
            </p>
          )}
        </div>
      </div>

      {/* Right rail: Aspire's side + developer view */}
      <div className="grid content-start gap-6">
        <div className="rounded-lg border border-ink bg-card p-4 shadow-sm">
          <h3 className="text-sm font-semibold">Aspire&apos;s side</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Aspire takes the other side, then hedges delta with SOL-PERP.</p>
          {quote ? (
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[13px]">
              <dt className="text-muted-foreground">Your delta</dt><dd className="num text-right">{sol(quote.requesterDeltaSol)}</dd>
              <dt className="text-muted-foreground">Aspire delta added</dt><dd className="num text-right">{sol(quote.aspireDeltaChangeSol)}</dd>
              <dt className="text-muted-foreground">Phoenix hedge</dt><dd className="num text-right font-semibold">{sol(quote.hedge.perpSol, 2)}{quote.hedge.capped && <span className="block text-[11px] font-normal text-muted-foreground">capped at $100</span>}</dd>
              <dt className="text-muted-foreground">Hedge notional · fee</dt><dd className="num text-right">{usd(quote.hedge.notionalUsd)} · {usd(quote.hedge.feeUsd)}</dd>
              <dt className="text-muted-foreground">Settles</dt>
              <dd className={cn("text-right font-medium", quote.execution.onchain ? "text-positive" : "text-muted-foreground")}>{quote.execution.onchain ? "On-chain · devnet" : "Quote only"}</dd>
            </dl>
          ) : (
            <p className="mt-3 text-[13px] text-muted-foreground">Request a quote to see Aspire&apos;s delta and hedge.</p>
          )}
          <p className="mt-3 rounded-lg bg-warning-soft px-2.5 py-1.5 text-[11px] text-warning-foreground">Hedge fills are simulated at Phoenix mainnet live prices. Options live on Solana devnet.</p>
        </div>
        <DevPanel request={request} quote={quote} />
      </div>
    </div>
  );
}

/** Plain-English version of the worker's 422 reasons; the raw text stays in the tooltip. */
function friendlyRfqError(msg: string): string {
  if (/need ≥\d+ venues/.test(msg)) return "too few option venues quote this expiry right now (Aspire needs two to agree). Pick a later expiry.";
  return msg;
}
