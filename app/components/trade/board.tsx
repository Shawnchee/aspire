"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import type { PublicKey } from "@solana/web3.js";
import { BadgeCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Window } from "@/components/site/bits";
import { usd } from "@/lib/format";
import { ASSETS, USDC_MINT } from "@/lib/constants";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { buildDraft } from "@/lib/plan-math";
import { buildCreatePlanTx, explainTxError } from "@/lib/tx";
import { sendAndConfirm } from "@/lib/send";
import { planPda } from "@aspire/shared";
import { useProgram } from "@/hooks/use-program";
import { ExplorerLink } from "@/components/site/bits";
import { cn } from "@/lib/utils";
import { expiryChoices, type OptKind } from "@/components/rfq/model";

interface SignedQuote { v: 2; quoteId: string; asset: "SOL"; type: OptKind; strike: number; expiry: number; direction: "sell"; pricePerSolUsd: number; minSize: number; maxSize: number; capNotionalUsd: number; spotAtSign: number; validUntil: number; signer: string }
interface Cell { type: OptKind; strike: number; pricePerSolUsd: number | null; accepted: boolean; reasons: string[]; capUsd: number; remainingUsd: number; minSize: number; maxSize: number; quote?: SignedQuote; signature?: string }
interface BoardData { expiry: number; spot: number; generatedAt: number; signer: string; liquidityUsd: number; maxDriftBps: number; refreshAt: number; notice?: string; puts: Cell[]; calls: Cell[] }
interface TakeResult { quote: SignedQuote; taker: string; size: number; premiumUsd: number; remainingUsd: number; next: { plan: { owner: string; side: "buy" | "sell"; strike: number; size: number; expiry: number; premiumUsd: number; minPremiumBpsPerDay: number }; priceNote: string; note: string } }
type Stage = "reserving" | "signing" | "confirming";
type Taken = { key: string; state: "loading"; stage: Stage } | { key: string; state: "error"; msg: string } | { key: string; state: "ok"; a: TakeResult; sig: string; plan: string };

const REFRESH_MS = 10_000;
const MIN_TAKE = 0.05, MAX_TAKE = 1;
/** What a take of `size` SOL pays at a signed price per SOL: whole micro-USD, rounded down, exactly as the worker computes it. */
const premiumOf = (pricePerSolUsd: number, size: number) => Math.floor((Math.round(pricePerSolUsd * 1e6) * Math.round(size * 100)) / 100) / 1e6;

async function errorOf(res: Response): Promise<string> {
  const j = await res.json().catch(() => null);
  return (j && typeof j === "object" && "error" in j && String(j.error)) || `HTTP ${res.status}`;
}

/** Plain-English version of the worker's reasons; the raw text stays in the tooltip. */
function friendly(reasons: string[]): string {
  const r = reasons.join("; ");
  if (/need ≥\d+ venues/.test(r)) return "Too few option venues quote this right now.";
  if (/wider than the structure is worth/.test(r)) return "Too cheap to quote at this size.";
  if (/liquidity used/.test(r)) return "Sold out for now. It refills as takes settle.";
  if (/not signed/.test(r)) return "Busy. Try again in a moment.";
  return r || "The pool won't take this now.";
}

/** What the seller locks until expiry: a put is cash-secured (strike × size in USDC), a call is covered (size in SOL). */
function lockOf(c: { type: OptKind; strike: number }, size: number): string {
  return c.type === "put" ? `${(c.strike * size).toFixed(2)} USDC` : `${size} SOL`;
}

/** Why this row can't be sold at the typed size, in a few words; null when it can. */
function sizeProblem(c: Cell, size: number, sizeOk: boolean): string | null {
  if (!sizeOk) return `Pick ${MIN_TAKE} to ${MAX_TAKE} SOL.`;
  if (size < c.minSize || size > c.maxSize) return `Take ${c.minSize} to ${c.maxSize} SOL here.`;
  if (c.strike * size > c.remainingUsd + 1e-9) return `Only ${usd(c.remainingUsd)} left here. Try a smaller size.`;
  return null;
}

function Side({ title, cells, onTake, taken, now, canTake, signer, size, sizeOk, feeBps }: { title: string; cells: Cell[]; onTake: (c: Cell) => void; taken: Taken | null; now: number; canTake: boolean; signer: string; size: number; sizeOk: boolean; feeBps: number }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-2 font-mono text-xs text-foreground/70">{title}</h3>
      <div className="overflow-x-auto rounded-lg border border-ink">
        <table className="data-table">
          <thead><tr><th>Price</th><th className="text-right">You lock</th><th className="text-right">You receive</th><th><span className="sr-only">Action</span></th></tr></thead>
          <tbody>
            {cells.map((c) => {
              const key = `${c.type}-${c.strike}`;
              const busy = taken?.key === key && taken.state === "loading";
              const left = c.quote ? Math.max(0, Math.ceil((c.quote.validUntil - now) / 1000)) : 0;
              const fits = sizeProblem(c, size, sizeOk);
              const live = !!c.quote && !!c.signature && left > 0;
              const ok = live && !fits;
              const gross = c.pricePerSolUsd === null || !sizeOk ? null : premiumOf(c.pricePerSolUsd, size);
              const pct = c.capUsd > 0 ? Math.max(0, Math.min(100, (c.remainingUsd / c.capUsd) * 100)) : 0;
              return (
                <tr key={key} title={ok ? undefined : [...c.reasons].join("; ")} className={cn(!ok && "text-muted-foreground")}>
                  <td className="num font-medium">
                    ${c.strike}
                    <span className="mt-1 block w-24" title={`Liquidity left ${usd(c.remainingUsd)} of ${usd(c.capUsd)}`}>
                      <span className="block h-1 overflow-hidden rounded-full bg-ink/10"><span className="block h-full bg-ink/60" style={{ width: `${pct}%` }} /></span>
                      <span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">left {usd(c.remainingUsd)} of {usd(c.capUsd)}</span>
                    </span>
                  </td>
                  <td className="num text-right text-muted-foreground">{sizeOk ? lockOf(c, size) : "—"}</td>
                  <td className="num text-right">
                    <span title={gross === null ? undefined : `Pool pays ${usd(gross)}; Aspire keeps ${feeBps / 100}%`}>{gross === null ? "—" : usd(gross * (1 - feeBps / 10_000))}</span>
                    {c.quote && (
                      <span className="mt-0.5 flex items-center justify-end gap-1.5 text-[11px] font-normal text-muted-foreground">
                        <span title={`Signed by Aspire · key ${signer.slice(0, 6)}…`} className="inline-flex items-center gap-0.5 rounded-full border border-ink/30 px-1.5 py-px">
                          <BadgeCheck className="size-3" aria-hidden />signed
                        </span>
                        {left > 0 ? `firm for ${left}s` : "expired"}
                      </span>
                    )}
                  </td>
                  <td className="text-right">
                    <Button size="sm" variant={ok ? "default" : "secondary"} disabled={!ok || !canTake || busy || taken?.state === "loading"} onClick={() => onTake(c)} aria-label={`Sell ${c.type} at $${c.strike}`}>
                      {busy && taken?.state === "loading" ? (taken.stage === "signing" ? "Sign…" : "…") : "Sell"}
                    </Button>
                    {!ok && <span className="block max-w-[11rem] text-[11px] leading-snug">{live ? fits : left === 0 && c.quote ? "Expired. New prices soon." : friendly(c.reasons)}</span>}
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
  const { publicKey, signTransaction, sendTransaction } = useWallet();
  const { connection } = useConnection();
  const { setVisible } = useWalletModal();
  // A Sell clicked before a wallet is connected: open the wallet modal, then take it once the wallet connects.
  const pending = useRef<Cell | null>(null);
  const [expiries] = useState(() => expiryChoices(Date.now()));
  // null = let the worker pick the expiry with the most takeable quotes right now.
  const [picked, setPicked] = useState<number | null>(null);
  const [sizeText, setSizeText] = useState("0.1");
  const [board, setBoard] = useState<BoardData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [taken, setTaken] = useState<Taken | null>(null);
  const seq = useRef(0);
  // Aspire's fee (Config.fee_bps) comes out of the premium; "You receive" shows the amount after it.
  const program = useProgram();
  const [feeBps, setFeeBps] = useState(1000);
  useEffect(() => {
    if (program.status !== "ready") return;
    program.client.fetchFeeBps(connection).then(setFeeBps).catch(() => {});
  }, [program, connection]);

  const sizeN = Math.round(Number(sizeText) * 100) / 100;
  const sizeOk = Number.isFinite(sizeN) && sizeN >= MIN_TAKE && sizeN <= MAX_TAKE && Math.abs(Number(sizeText) * 100 - sizeN * 100) < 1e-6;

  const load = useCallback(async () => {
    const my = ++seq.current;
    try {
      const res = await fetch(`/api/aspire/board${picked === null ? "" : `?expiry=${picked}`}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await errorOf(res));
      const b = (await res.json()) as BoardData;
      if (my !== seq.current) return;
      setBoard(b);
      setErr(null);
    } catch (e) {
      if (my === seq.current) setErr(e instanceof Error ? e.message : "board failed");
    }
  }, [picked]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const t = setInterval(() => !document.hidden && void load(), REFRESH_MS);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  function take(c: Cell) {
    if (!c.quote || !c.signature) return;
    if (!publicKey) { pending.current = c; setVisible(true); return; }
    void takeAs(c, publicKey);
  }

  async function shortfall(q: SignedQuote, size: number, pk: PublicKey): Promise<string | null> {
    if (q.type === "put") {
      const need = q.strike * size;
      const r = await connection.getParsedTokenAccountsByOwner(pk, { mint: USDC_MINT });
      const have = r.value.reduce((s, a) => s + Number(a.account.data.parsed?.info?.tokenAmount?.uiAmount ?? 0), 0);
      return have + 1e-9 < need ? `This put locks ${need.toFixed(2)} devnet USDC; your wallet has ${have.toFixed(2)}. Get devnet USDC at faucet.circle.com (Solana Devnet), or sell a call instead.` : null;
    }
    const need = size + 0.01; // collateral plus rent and fees
    const have = (await connection.getBalance(pk)) / LAMPORTS_PER_SOL;
    return have < need ? `This call locks ${size} SOL (plus ~0.01 for fees); your wallet has ${have.toFixed(3)} devnet SOL. Get some at faucet.solana.com.` : null;
  }

  async function takeAs(c: Cell, pk: PublicKey) {
    if (!c.quote || !c.signature) return;
    const size = sizeN; // the size typed when Sell was clicked
    if (!sizeOk || sizeProblem(c, size, sizeOk)) { setTaken({ key: `${c.type}-${c.strike}`, state: "error", msg: sizeProblem(c, size, sizeOk) ?? `Pick ${MIN_TAKE} to ${MAX_TAKE} SOL.` }); return; }
    if (c.quote.validUntil <= Date.now()) { setTaken({ key: `${c.type}-${c.strike}`, state: "error", msg: "quote expired while connecting; pick a fresh one" }); return; }
    const key = `${c.type}-${c.strike}`;
    setTaken({ key, state: "loading", stage: "reserving" });
    try {
      // 0. Check the wallet holds the collateral before reserving the quote, so a short wallet doesn't burn it.
      const short = await shortfall(c.quote, size, pk);
      if (short) { setTaken({ key, state: "error", msg: short }); return; }
      // 1. Reserve this size of the signed liquidity for this wallet, honoured at the signed price per SOL.
      const res = await fetch("/api/aspire/board/take", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ quote: c.quote, signature: c.signature, taker: pk.toBase58(), size }), cache: "no-store" });
      if (!res.ok) { void load(); throw new Error(await errorOf(res)); }
      const a = (await res.json()) as TakeResult;
      void load(); // the strike's liquidity just fell: show it now, not at the next refresh
      // 2. Open the plan on devnet from the user's wallet: a put locks USDC (side buy), a call locks SOL (side sell).
      const p = a.next.plan;
      const nowSecs = Math.floor(Date.now() / 1000);
      const draft = buildDraft({ goal: p.side, asset: ASSETS.SOL, quick: false, targetDollars: p.strike, exitDollars: null, amount: p.side === "buy" ? p.strike * p.size : p.size, horizonEnd: a.quote.expiry, minPayBps: p.minPremiumBpsPerDay, now: nowSecs });
      if (draft.error) throw new Error(draft.error);
      const tx = await buildCreatePlanTx(connection, pk, ASSETS.SOL, draft);
      setTaken({ key, state: "loading", stage: "signing" });
      const sig = await sendAndConfirm(connection, { sendTransaction, signTransaction }, tx, (st) => st === "confirming" && setTaken({ key, state: "loading", stage: "confirming" }));
      setTaken({ key, state: "ok", a, sig, plan: planPda(pk, draft.args.nonce)[0].toBase58() });
      void load();
    } catch (e) {
      console.error("[aspire] sell failed", e, (e as { logs?: string[] })?.logs);
      const { message, cancelled } = explainTxError(e);
      setTaken({ key, state: "error", msg: cancelled ? "Cancelled in your wallet." : message || (e instanceof Error ? e.message : "could not sell") });
    }
  }

  useEffect(() => {
    const c = pending.current;
    if (!publicKey || !c) return;
    pending.current = null;
    void takeAs(c, publicKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicKey]);

  const shown = board && (picked === null || board.expiry === picked) ? board : null;
  const expiry = picked ?? shown?.expiry ?? null;
  const secs = shown ? Math.max(0, Math.ceil((shown.refreshAt - now) / 1000)) : 0;

  return (
    <Window title="~/board" actions={<span className="num font-mono text-xs text-muted-foreground">{shown ? `new prices in ${secs}s` : "loading"}</span>} bodyClassName="grid gap-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <div className="grid gap-2">
          <span className="text-xs font-medium text-muted-foreground">Expiry</span>
          <div className="flex flex-wrap gap-2">
            {expiries.map((e) => (
              <button key={e.expiry} type="button" aria-pressed={expiry === e.expiry} onClick={() => setPicked(e.expiry)}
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
      {!sizeOk && <p className="text-sm text-destructive">Size must be {MIN_TAKE} to {MAX_TAKE} SOL, in steps of 0.01.</p>}
      {err && <p className="text-sm text-destructive">Board unavailable: {err}</p>}
      {shown?.notice && <p className="text-sm text-muted-foreground">{friendly([shown.notice])}</p>}
      {!publicKey && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-ink bg-secondary px-3 py-2 text-sm">
          <span>Connect a wallet to take a quote. Sell opens it too.</span>
          <Button size="sm" variant="outline" onClick={() => setVisible(true)}>Connect wallet</Button>
        </div>
      )}

      {!shown && !err && <p className="text-sm text-muted-foreground">Loading prices…</p>}
      {shown && (
        <div className="grid gap-5 md:grid-cols-2">
          <Side title="SOL down (puts)" cells={shown.puts} onTake={take} taken={taken} now={now} canTake signer={shown.signer} size={sizeN} sizeOk={sizeOk} feeBps={feeBps} />
          <Side title="SOL up (calls)" cells={shown.calls} onTake={take} taken={taken} now={now} canTake signer={shown.signer} size={sizeN} sizeOk={sizeOk} feeBps={feeBps} />
        </div>
      )}

      {taken?.state === "loading" && <p className="text-sm text-muted-foreground">{taken.stage === "reserving" ? "Reserving your quote…" : taken.stage === "signing" ? "Confirm in your wallet…" : "Confirming on Solana devnet…"}</p>}
      {taken?.state === "error" && <p className="text-sm text-destructive">{taken.msg}</p>}
      {taken?.state === "ok" && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-ink bg-secondary p-3 text-sm">
          <span>Plan open: sell {taken.a.next.plan.size} SOL {taken.a.quote.type} at ${taken.a.next.plan.strike} for <b className="num">{usd(taken.a.premiumUsd * (1 - feeBps / 10_000))}</b> after fees. Paid when the pool takes it, in a few minutes.</span>
          <ExplorerLink sig={taken.sig} />
          <Link href={`/plan/${taken.plan}`} className="underline underline-offset-4 hover:no-underline">Track it</Link>
        </div>
      )}

      <p className="text-xs text-muted-foreground" title={taken?.state === "ok" ? taken.a.next.priceNote : undefined}>Prices are signed by Aspire and shared: each strike has {shown ? usd(shown.liquidityUsd) : "limited"} to fill, first come first served. You receive the premium after Aspire&apos;s {feeBps / 100}% fee. Devnet. Signed price honoured off-chain by the worker, not the program. Hedge simulated at Phoenix prices.</p>
      <p className="text-sm">Need a spread, butterfly or condor? <Link href="/rfq" className="text-primary underline-offset-4 hover:underline">Request a custom quote.</Link></p>
    </Window>
  );
}
