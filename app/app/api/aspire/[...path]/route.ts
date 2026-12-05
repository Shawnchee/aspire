import { WorkerError, workerFetch } from "@/lib/server/worker";
import { clientIp } from "../../_lib/guard";

export const dynamic = "force-dynamic";

// Proxy to the worker's public Aspire API (docs/perps-hackathon/API.md). Only the routes and query params listed here are
// forwarded; anything else is a 404 / dropped. POST is limited to the RFQ and board-take routes, with the body rebuilt from known fields.

const posNum = (v: string | null) => {
  const n = Number(v);
  return v !== null && v !== "" && Number.isFinite(n) && n > 0 && n < 1e9 ? String(n) : null;
};
const intIn = (min: number, max: number) => (v: string | null) => {
  const n = Number(v);
  return v !== null && Number.isInteger(n) && n >= min && n <= max ? String(n) : null;
};

const ROUTES: Record<string, { path: string; params?: Record<string, (v: string | null) => string | null> }> = {
  risk: { path: "/v1/risk" },
  summary: { path: "/v1/summary" },
  "hedge/status": { path: "/v1/hedge/status" },
  "hedge/fills": { path: "/v1/hedge/fills", params: { limit: intIn(1, 500) } },
  "hedge/history": { path: "/v1/hedge/history", params: { limit: intIn(1, 5000) } },
  board: { path: "/v1/board", params: { expiry: intIn(1_600_000_000, 4_102_444_800) } },
  "board/best": { path: "/v1/board/best", params: { size: posNum } },
  "board/signer": { path: "/v1/board/signer" },
  quote: {
    path: "/v1/quote",
    params: {
      side: (v) => (v === "put" || v === "call" ? v : null),
      strike: posNum,
      size: posNum,
      expiry: intIn(1_600_000_000, 4_102_444_800),
    },
  },
};

const RFQ_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function forward(path: string, init: RequestInit = {}) {
  try {
    const res = await workerFetch(path, { timeoutMs: 8000, ...init });
    const body = await res.json().catch(() => null);
    if (res.ok && body !== null) return Response.json(body, { headers: { "Cache-Control": "no-store" } });
    // 4xx from the worker are the caller's to see (bad params, expired or quote-only RFQ); anything else is unavailability.
    if (res.status >= 400 && res.status < 500) return Response.json(body ?? { error: "bad request" }, { status: res.status });
    const msg = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : "bad worker response";
    return Response.json({ error: msg }, { status: 503 });
  } catch (e) {
    return Response.json({ error: e instanceof WorkerError ? e.message : "worker unreachable" }, { status: 503 });
  }
}

/** Rebuild an RFQ body from known fields only (the worker validates the values). */
function rfqBody(b: unknown): string | null {
  if (!b || typeof b !== "object") return null;
  const o = b as Record<string, unknown>;
  const strikes = Array.isArray(o.strikes) ? o.strikes.slice(0, 4).map(Number) : null;
  if (!strikes) return null;
  return JSON.stringify({
    structure: String(o.structure ?? ""), type: o.type === "put" || o.type === "call" ? o.type : undefined, strikes,
    expiry: Number(o.expiry), size: Number(o.size), direction: o.direction === "sell" ? "sell" : "buy",
  });
}

/** Rebuild a board-take body from known fields only (quote, signature, taker, size); the worker verifies the signature and every value. */
function boardTakeBody(b: unknown): string | null {
  if (!b || typeof b !== "object") return null;
  const o = b as { quote?: unknown; signature?: unknown; taker?: unknown; size?: unknown };
  if (!o.quote || typeof o.quote !== "object" || typeof o.signature !== "string" || typeof o.taker !== "string" || typeof o.size !== "number") return null;
  const q = o.quote as Record<string, unknown>;
  return JSON.stringify({
    quote: {
      v: q.v, quoteId: String(q.quoteId ?? ""), asset: String(q.asset ?? ""), type: String(q.type ?? ""), strike: Number(q.strike),
      expiry: Number(q.expiry), direction: String(q.direction ?? ""), pricePerSolUsd: Number(q.pricePerSolUsd), minSize: Number(q.minSize),
      maxSize: Number(q.maxSize), capNotionalUsd: Number(q.capNotionalUsd), spotAtSign: Number(q.spotAtSign),
      validUntil: Number(q.validUntil), signer: String(q.signer ?? ""),
    },
    signature: o.signature.slice(0, 200),
    taker: o.taker.slice(0, 64),
    size: o.size,
  });
}

export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (path.length === 1 && path[0] === "rfq") {
    const body = rfqBody(await req.json().catch(() => null));
    if (!body) return Response.json({ error: "body must be a JSON object with strikes" }, { status: 400 });
    return forward("/v1/rfq", { method: "POST", body, headers: { "content-type": "application/json" } });
  }
  if (path.length === 2 && path[0] === "board" && path[1] === "take") {
    const body = boardTakeBody(await req.json().catch(() => null));
    if (!body) return Response.json({ error: "body must be { quote, signature, taker, size }" }, { status: 400 });
    const ip = clientIp(req); // the worker rate-limits take attempts per client IP
    return forward("/v1/board/take", { method: "POST", body, headers: { "content-type": "application/json", ...(ip ? { "X-Client-IP": ip } : {}) } });
  }
  if (path.length === 3 && path[0] === "rfq" && RFQ_ID.test(path[1]) && path[2] === "accept") return forward(`/v1/rfq/${path[1]}/accept`, { method: "POST" });
  return Response.json({ error: "not found" }, { status: 404 });
}

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (path.length === 2 && path[0] === "rfq" && RFQ_ID.test(path[1])) return forward(`/v1/rfq/${path[1]}`);
  const key = path.join("/");
  const route = Object.hasOwn(ROUTES, key) ? ROUTES[key] : undefined;
  if (!route) return Response.json({ error: "not found" }, { status: 404 });

  const q = new URL(req.url).searchParams;
  const out = new URLSearchParams();
  for (const [name, check] of Object.entries(route.params ?? {})) {
    const v = check(q.get(name));
    if (v !== null) out.set(name, v);
  }
  const qs = out.toString();

  try {
    const res = await workerFetch(`${route.path}${qs ? `?${qs}` : ""}`, { timeoutMs: 5000 });
    const body = await res.json().catch(() => null);
    if (res.ok && body !== null) return Response.json(body, { headers: { "Cache-Control": "no-store" } });
    // Bad params are the caller's to fix; everything else means the hedge service is unavailable.
    if (res.status === 400) return Response.json(body ?? { error: "bad request" }, { status: 400 });
    const msg = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : "bad worker response";
    return Response.json({ error: msg }, { status: 503 });
  } catch (e) {
    return Response.json({ error: e instanceof WorkerError ? e.message : "worker unreachable" }, { status: 503 });
  }
}
