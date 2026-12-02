"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Fill, HedgeStatus, HistoryPoint, Risk, Summary } from "./types";

export type AspireData = {
  status: HedgeStatus | null;
  risk: Risk | null;
  fills: Fill[] | null;
  history: HistoryPoint[] | null;
  summary: Summary | null;
};

export type AspireState = AspireData & {
  /** true until the first round of requests settles */
  loading: boolean;
  /** last error from any endpoint this tick (null when all succeeded) */
  error: string | null;
  /** ms timestamp of the last tick where every endpoint answered */
  lastOk: number | null;
  reload: () => void;
};

const ENDPOINTS = {
  status: "/api/aspire/hedge/status",
  risk: "/api/aspire/risk",
  fills: "/api/aspire/hedge/fills?limit=50",
  history: "/api/aspire/hedge/history?limit=500",
  summary: "/api/aspire/summary",
} as const;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body && typeof body === "object" && "error" in body && String(body.error)) || `HTTP ${res.status}`);
  return body as T;
}

/** Polls the Aspire worker endpoints every `pollMs` (skips ticks while the tab is hidden). Keeps last good data on error. */
export function useAspire(pollMs = 5000): AspireState {
  const [data, setData] = useState<AspireData>({ status: null, risk: null, fills: null, history: null, summary: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastOk, setLastOk] = useState<number | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const keys = Object.keys(ENDPOINTS) as (keyof typeof ENDPOINTS)[];
    const results = await Promise.allSettled(keys.map((k) => getJson<unknown>(ENDPOINTS[k])));
    inFlight.current = false;
    const next: Partial<AspireData> = {};
    let firstErr: string | null = null;
    results.forEach((r, i) => {
      if (r.status === "fulfilled") (next as Record<string, unknown>)[keys[i]] = r.value;
      else firstErr ??= r.reason instanceof Error ? r.reason.message : "request failed";
    });
    setData((d) => ({ ...d, ...next }));
    setError(firstErr);
    if (!firstErr) setLastOk(Date.now());
    setLoading(false);
  }, []);

  useEffect(() => {
    // Initial fetch, then poll. setState happens after the awaited fetches, not synchronously in the effect.
    const first = setTimeout(load, 0);
    const t = setInterval(() => {
      if (!document.hidden) load();
    }, pollMs);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load, pollMs]);

  return { ...data, loading, error, lastOk, reload: load };
}
