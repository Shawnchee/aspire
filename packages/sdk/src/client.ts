import type { Fill, HedgeStatus, HistoryPoint, Quote, QuoteParams, Risk, Summary } from "./types.js";

export type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

export interface AspireClientOptions {
  /** Worker base URL, e.g. http://127.0.0.1:8787 */
  baseUrl: string;
  /** Custom fetch (tests, polyfills). Defaults to global fetch. */
  fetch?: FetchLike;
}

/** Thrown on any non-2xx response or unreadable body. `status` is 0 for network errors. */
export class AspireApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly path: string,
    readonly serverError?: string,
  ) {
    super(message);
    this.name = "AspireApiError";
  }
}

const SIDES = new Set(["put", "call"]);

/**
 * Client for the Aspire public API (read-only, no auth).
 * Hedge data is SIMULATED at Phoenix mainnet live prices (`mode: "simulated"`); no mainnet transactions are sent.
 */
export class AspireClient {
  readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor({ baseUrl, fetch: f }: AspireClientOptions) {
    if (!baseUrl) throw new Error("AspireClient: baseUrl is required");
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    const impl = f ?? (globalThis.fetch as unknown as FetchLike | undefined);
    if (!impl) throw new Error("AspireClient: no global fetch; pass { fetch }");
    this.fetchImpl = impl;
  }

  /** Price the pool would pay to buy this option now, plus the delta it adds. */
  quote(p: QuoteParams): Promise<Quote> {
    if (!SIDES.has(p.side)) throw new Error(`quote: side must be "put" or "call", got ${String(p.side)}`);
    for (const k of ["strike", "size", "expiry"] as const) {
      if (!Number.isFinite(p[k]) || p[k] <= 0) throw new Error(`quote: ${k} must be a positive number`);
    }
    const qs = new URLSearchParams({ side: p.side, strike: String(p.strike), size: String(p.size), expiry: String(Math.trunc(p.expiry)) });
    return this.get<Quote>(`/v1/quote?${qs}`);
  }

  /** Pool net delta right now. */
  risk(): Promise<Risk> {
    return this.get<Risk>("/v1/risk");
  }

  /** Hedge keeper status (simulated fills at Phoenix mainnet prices). */
  hedgeStatus(): Promise<HedgeStatus> {
    return this.get<HedgeStatus>("/v1/hedge/status");
  }

  /** Simulated hedge fills, newest first. */
  fills(limit?: number): Promise<Fill[]> {
    return this.get<Fill[]>(`/v1/hedge/fills${limitQs(limit)}`);
  }

  /** Keeper history, oldest first (≤ 1 point/min). */
  history(limit?: number): Promise<HistoryPoint[]> {
    return this.get<HistoryPoint[]>(`/v1/hedge/history${limitQs(limit)}`);
  }

  /** Plain-English risk summary (deterministic template, no LLM). */
  summary(): Promise<Summary> {
    return this.get<Summary>("/v1/summary");
  }

  private async get<T>(path: string): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.baseUrl + path, { method: "GET", headers: { accept: "application/json" } });
    } catch (e) {
      throw new AspireApiError(`Aspire API ${path}: network error: ${(e as Error).message}`, 0, path);
    }
    const text = await res.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    if (!res.ok) {
      const serverError =
        body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string" ? (body as { error: string }).error : undefined;
      const detail = serverError ?? (text.slice(0, 200) || res.statusText);
      throw new AspireApiError(`Aspire API ${path}: HTTP ${res.status}: ${detail}`, res.status, path, serverError);
    }
    if (body === undefined) throw new AspireApiError(`Aspire API ${path}: invalid JSON response`, res.status, path);
    return body as T;
  }
}

function limitQs(limit?: number): string {
  if (limit === undefined) return "";
  if (!Number.isInteger(limit) || limit <= 0) throw new Error("limit must be a positive integer");
  return `?limit=${limit}`;
}
