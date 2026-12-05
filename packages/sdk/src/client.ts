import type { Board, BoardBest, BoardParams, BoardSigner, BoardTake, BoardTakeParams, Fill, HedgeStatus, HistoryPoint, Quote, QuoteParams, Risk, RfqAccept, RfqParams, RfqQuote, Summary } from "./types.js";

export type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal; body?: string }) => Promise<Response>;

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
 * Client for the Aspire public API (no auth; nothing here signs or sends a transaction).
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

  /** Firm RFQ quote for a vanilla, vertical, butterfly, condor or iron condor (live 30 s). Sends no transaction. */
  rfq(p: RfqParams): Promise<RfqQuote> {
    if (!Array.isArray(p.strikes) || p.strikes.some((k) => !Number.isFinite(k) || k <= 0)) throw new Error("rfq: strikes must be positive numbers");
    if (!Number.isFinite(p.size) || p.size <= 0) throw new Error("rfq: size must be a positive number");
    return this.send<RfqQuote>("POST", "/v1/rfq", { ...p, expiry: Math.trunc(p.expiry) });
  }

  /** Read an RFQ quote (status live / expired / accepted). */
  getRfq(id: string): Promise<RfqQuote> {
    return this.get<RfqQuote>(`/v1/rfq/${encodeURIComponent(id)}`);
  }

  /** Accept a live, on-chain-executable quote. Returns the devnet plan to create; signs nothing. */
  acceptRfq(id: string): Promise<RfqAccept> {
    return this.send<RfqAccept>("POST", `/v1/rfq/${encodeURIComponent(id)}/accept`);
  }

  /** Standing board: signed "sell to the pool" liquidity (a price per SOL and a cap per strike) for puts and calls at one listed expiry. Without `expiry` the worker picks the one with the most takeable cells. */
  board(p: BoardParams = {}): Promise<Board> {
    const qs = new URLSearchParams();
    if (p.expiry !== undefined) {
      if (!Number.isFinite(p.expiry) || p.expiry <= 0) throw new Error("board: expiry must be a positive number");
      qs.set("expiry", String(Math.trunc(p.expiry)));
    }
    const q = qs.toString();
    return this.get<Board>(`/v1/board${q ? `?${q}` : ""}`);
  }

  /** The key that signs board quotes and the exact message format. Verify quotes against this key (see `verifyQuote`). */
  boardSigner(): Promise<BoardSigner> {
    return this.get<BoardSigner>("/v1/board/signer");
  }

  /** The listed expiry with the most cells the pool would take right now. Pricing only; nothing is signed. */
  boardBest(size?: number): Promise<BoardBest> {
    if (size !== undefined && (!Number.isFinite(size) || size <= 0)) throw new Error("boardBest: size must be a positive number");
    return this.get<BoardBest>(`/v1/board/best${size === undefined ? "" : `?size=${size}`}`);
  }

  /**
   * Take part of a signed quote's liquidity at exactly its signed price per SOL (no re-pricing). Many wallets can take the same quote until the strike's liquidity is used.
   * `size` is SOL in whole 0.01 lots within the quote's minSize..maxSize; `taker` is the wallet the plan is for. Returns the devnet plan; signs nothing.
   * Errors: 400 bad size, 401 bad signature, 410 expired, 409 liquidity used, price moved too far, wallet share reached, or the pool cannot take it now.
   */
  takeBoard(p: BoardTakeParams): Promise<BoardTake> {
    if (!p || typeof p.signature !== "string" || !p.signature) throw new Error("takeBoard: signature is required");
    if (!p.quote || typeof p.quote.quoteId !== "string") throw new Error("takeBoard: quote is required");
    if (typeof p.taker !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.taker)) throw new Error("takeBoard: taker must be a base58 wallet public key");
    if (typeof p.size !== "number" || !Number.isFinite(p.size) || p.size <= 0) throw new Error("takeBoard: size must be a positive number of SOL");
    return this.send<BoardTake>("POST", "/v1/board/take", { quote: p.quote, signature: p.signature, taker: p.taker, size: p.size });
  }

  private get<T>(path: string): Promise<T> {
    return this.send<T>("GET", path);
  }

  private async send<T>(method: "GET" | "POST", path: string, payload?: unknown): Promise<T> {
    let res: Response;
    try {
      const headers: Record<string, string> = { accept: "application/json" };
      if (payload !== undefined) headers["content-type"] = "application/json";
      res = await this.fetchImpl(this.baseUrl + path, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) });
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
