import { usd } from "@/lib/format";

const ok = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);

/** Signed SOL amount: "+0.3476 SOL" / "−0.35 SOL". */
export function sol(n: number | null | undefined, dp = 4): string {
  if (!ok(n)) return "—";
  const s = Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: dp, minimumFractionDigits: Math.min(2, dp) });
  if (n === 0) return `${s} SOL`;
  return `${n > 0 ? "+" : "−"}${s} SOL`;
}

/** Signed dollars: "+$1.15" / "−$0.02". */
export function signedUsd(n: number | null | undefined): string {
  if (!ok(n)) return "—";
  if (n === 0) return usd(0);
  return `${n > 0 ? "+" : "−"}${usd(Math.abs(n))}`;
}

/** Price with 2–3 dp. */
export function price(n: number | null | undefined): string {
  if (!ok(n)) return "—";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 })}`;
}

/** Tailwind colour class for a signed money value. */
export function tone(n: number | null | undefined): string {
  if (!ok(n) || n === 0) return "";
  return n > 0 ? "text-positive" : "text-destructive";
}

export function timeShort(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export function dateTimeShort(ms: number): string {
  return new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}
