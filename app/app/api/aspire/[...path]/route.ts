import { WorkerError, workerFetch } from "@/lib/server/worker";

export const dynamic = "force-dynamic";

// Read-only proxy to the worker's public Aspire API (docs/perps-hackathon/API.md). Only the routes and query params
// listed here are forwarded; anything else is a 404 / dropped.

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

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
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
