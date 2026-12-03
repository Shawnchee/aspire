"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Window } from "@/components/site/bits";
import { usd } from "@/lib/format";
import { cn } from "@/lib/utils";
import { expiryChoices, type OptKind, type RfqAccept } from "@/components/rfq/model";

interface Cell { type: OptKind; strike: number; premiumUsd: number | null; accepted: boolean; reasons: string[]; deltaSol: number | null }
interface BoardData { expiry: number; spot: number; size: number; generatedAt: number; validUntil: number; puts: Cell[]; calls: Cell[] }
type Taken = { key: string; state: "loading" } | { key: string; state: "error"; msg: string } | { key: string; state: "ok"; a: RfqAccept };

const REFRESH_MS = 10_000;

async function errorOf(res: Response): Promise<string> {
  const j = await res.json().catch(() => null);
  return (j && typeof j === "object" && "error" in j && String(j.error)) || `HTTP ${res.status}`;
}

/** Plain-English version of the worker's reasons; the raw text stays in the tooltip. */
function friendly(reasons: string[]): string {
  const r = reasons.join("; ");
  if (/need ≥\d+ venues/.test(r)) return "Too few option venues quote this right now.";
  if (/wider than the structure is worth/.test(r)) return "Too cheap to quote at this size.";
  return r || "The pool won't take this now.";
}

function Side({ title, cells, onTake, taken }: { title: string; cells: Cell[]; onTake: (c: Cell) => void; taken: Taken | null }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-2 font-mono text-xs text-foreground/70">{title}</h3>
      <div className="overflow-x-auto rounded-lg border border-ink">
        <table className="data-table">
          <thead><tr><th>Price</th><th className="text-right">You receive</th><th><span className="sr-only">Action</span></th></tr></thead>
          <tbody>
            {cells.map((c) => {
              const key = `${c.type}-${c.strike}`;
              const busy = taken?.key === key && taken.state === "loading";
              const ok = c.accepted && c.premiumUsd !== null;
              return (
                <tr key={key} title={ok ? undefined : [...c.reasons].join("; ")} className={cn(!ok && "text-muted-foreground")}>
                  <td className="num font-medium">${c.strike}</td>
                  <td className="num text-right">{c.premiumUsd === null ? "—" : usd(c.premiumUsd)}</td>
                  <td className="text-right">
                    <Button size="sm" variant={ok ? "default" : "secondary"} disabled={!ok || taken?.state === "loading"} onClick={() => onTake(c)} aria-label={`Sell ${c.type} at $${c.strike}`}>
                      {busy ? "Selling…" : "Sell"}
                    </Button>
                    {!ok && <span className="block max-w-[11rem] text-[11px] leading-snug">{friendly(c.reasons)}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function QuoteBoard() {
  const [expiries] = useState(() => expiryChoices(Date.now()));
  // Same default as the RFQ page: the first Friday at least 2.5 days out.
  const [expiry, setExpiry] = useState(() => (expiries.find((e) => new Date(e.expiry * 1000).getUTCDay() === 5 && e.expiry * 1000 - Date.now() >= 2.5 * 86_400_000) ?? expiries[expiries.length - 1]).expiry);
  const [sizeText, setSizeText] = useState("0.1");
  const [board, setBoard] = useState<BoardData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [nextAt, setNextAt] = useState(() => Date.now() + REFRESH_MS);
  const [now, setNow] = useState(() => Date.now());
  const [taken, setTaken] = useState<Taken | null>(null);
  const seq = useRef(0);

  const sizeN = Math.round(Number(sizeText) * 100) / 100;
  const sizeOk = Number.isFinite(sizeN) && sizeN >= 0.01 && sizeN <= 10;

  const load = useCallback(async () => {
    if (!sizeOk) return;
    const my = ++seq.current;
    try {
      const res = await fetch(`/api/aspire/board?expiry=${expiry}&size=${sizeN}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await errorOf(res));
      const b = (await res.json()) as BoardData;
      if (my !== seq.current) return;
      setBoard(b);
      setErr(null);
    } catch (e) {
      if (my === seq.current) setErr(e instanceof Error ? e.message : "board failed");
    } finally {
      if (my === seq.current) setNextAt(Date.now() + REFRESH_MS);
    }
  }, [expiry, sizeN, sizeOk]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const t = setInterval(() => !document.hidden && void load(), REFRESH_MS);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  async function take(c: Cell) {
    const key = `${c.type}-${c.strike}`;
    setTaken({ key, state: "loading" });
    try {
      const res = await fetch("/api/aspire/board/take", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expiry, size: sizeN, type: c.type, strike: c.strike }), cache: "no-store" });
      if (!res.ok) throw new Error(await errorOf(res));
      setTaken({ key, state: "ok", a: (await res.json()) as RfqAccept });
    } catch (e) {
      setTaken({ key, state: "error", msg: e instanceof Error ? e.message : "could not sell" });
    }
  }

  const secs = Math.max(0, Math.ceil((nextAt - now) / 1000));
  const shown = board && board.expiry === expiry && board.size === sizeN ? board : null;

  return (
    <Window title="~/board" actions={<span className="num font-mono text-xs text-muted-foreground">{sizeOk ? `refresh in ${secs}s` : "paused"}</span>} bodyClassName="grid gap-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <div className="grid gap-2">
          <span className="text-xs font-medium text-muted-foreground">Expiry</span>
          <div className="flex flex-wrap gap-2">
            {expiries.map((e) => (
              <button key={e.expiry} type="button" aria-pressed={expiry === e.expiry} onClick={() => setExpiry(e.expiry)}
                className={cn("num rounded-lg border px-3 py-1.5 text-sm transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", expiry === e.expiry ? "border-ink bg-secondary font-semibold" : "border-ink/30 hover:bg-secondary/60")}>
                {e.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-2">
          <label htmlFor="board-size" className="text-xs font-medium text-muted-foreground">Size (SOL)</label>
          <Input id="board-size" inputMode="decimal" value={sizeText} onChange={(e) => setSizeText(e.target.value)} aria-invalid={!sizeOk} className="num h-9 w-28" />
        </div>
        <p className="num ml-auto text-sm text-muted-foreground">SOL <span className="font-semibold text-foreground">{shown ? `$${shown.spot.toFixed(2)}` : "—"}</span></p>
      </div>
      {!sizeOk && <p className="text-sm text-destructive">Size must be between 0.01 and 10 SOL.</p>}
      {err && <p className="text-sm text-destructive">Board unavailable: {err}</p>}

      {!shown && !err && sizeOk && <p className="text-sm text-muted-foreground">Loading prices…</p>}
      {shown && (
        <div className="grid gap-5 md:grid-cols-2">
          <Side title="SOL down (puts)" cells={shown.puts} onTake={take} taken={taken} />
          <Side title="SOL up (calls)" cells={shown.calls} onTake={take} taken={taken} />
        </div>
      )}

      {taken?.state === "error" && <p className="text-sm text-destructive">{taken.msg}</p>}
      {taken?.state === "ok" && (
        <p className="rounded-lg border border-ink/30 bg-secondary p-3 text-sm text-pretty">
          Sold. You receive <b className="num">{usd(-taken.a.quote.netPremiumUsd)}</b> for {taken.a.next.plan.size} SOL at ${taken.a.next.plan.strike}. Next on devnet: a <b>{taken.a.next.plan.side}</b> plan with those numbers. {taken.a.next.note}
        </p>
      )}

      <p className="text-xs text-muted-foreground text-pretty">
        Prices are indicative and re-checked when you sell. Options run on Solana devnet; the hedge is simulated at Phoenix mainnet prices.
      </p>
      <p className="text-sm">Need a spread, butterfly or condor? <Link href="/rfq" className="text-primary underline-offset-4 hover:underline">Request a custom quote.</Link></p>
    </Window>
  );
}
