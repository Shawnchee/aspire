import { test } from "node:test";
import assert from "node:assert/strict";
import { AspireApiError, AspireClient, verifyQuote, quoteMessage, type FetchLike, type HedgeStatus, type Quote } from "../src/index.js";

function fakeFetch(status: number, body: unknown, calls: string[] = []): FetchLike {
  return async (url) => {
    calls.push(url);
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return new Response(text, { status, headers: { "content-type": "application/json" } });
  };
}

const QUOTE: Quote = {
  side: "put", strike: 70, size: 0.5, expiry: 1796500000, spot: 72.37, iv: 0.62, tYears: 0.009,
  fairPremiumUsd: 0.41, premiumUsd: 0.35, capUsd: 0.525, capped: false,
  deltaPerUnit: -0.31, poolDeltaChangeSol: 0.345, hedgeChangeSol: -0.345,
  accepted: true, reasons: [], quotedAt: 1796210000000,
};

test("quote encodes params and strips trailing slash", async () => {
  const calls: string[] = [];
  const c = new AspireClient({ baseUrl: "http://w.test/", fetch: fakeFetch(200, QUOTE, calls) });
  const q = await c.quote({ side: "put", strike: 70, size: 0.5, expiry: 1796500000.9 });
  assert.deepEqual(q, QUOTE);
  const u = new URL(calls[0]);
  assert.equal(u.origin + u.pathname, "http://w.test/v1/quote");
  assert.deepEqual(Object.fromEntries(u.searchParams), { side: "put", strike: "70", size: "0.5", expiry: "1796500000" });
});

test("quote rejects bad input before fetching", () => {
  const calls: string[] = [];
  const c = new AspireClient({ baseUrl: "http://w.test", fetch: fakeFetch(200, QUOTE, calls) });
  assert.throws(() => c.quote({ side: "straddle" as never, strike: 70, size: 1, expiry: 1 }), /side/);
  assert.throws(() => c.quote({ side: "call", strike: -1, size: 1, expiry: 1 }), /strike/);
  assert.throws(() => c.quote({ side: "call", strike: 70, size: NaN, expiry: 1 }), /size/);
  assert.equal(calls.length, 0);
});

test("routes and limit query", async () => {
  const calls: string[] = [];
  const c = new AspireClient({ baseUrl: "http://w.test", fetch: fakeFetch(200, [], calls) });
  await c.risk();
  await c.hedgeStatus();
  await c.fills();
  await c.fills(10);
  await c.history(500);
  await c.summary();
  assert.deepEqual(
    calls.map((u) => u.replace("http://w.test", "")),
    ["/v1/risk", "/v1/hedge/status", "/v1/hedge/fills", "/v1/hedge/fills?limit=10", "/v1/hedge/history?limit=500", "/v1/summary"],
  );
  assert.throws(() => c.fills(0), /limit/);
});

test("type passthrough keeps simulated label", async () => {
  const status = { mode: "simulated", venue: "phoenix-mainnet-prices", symbol: "SOL", haltReason: null } as unknown as HedgeStatus;
  const c = new AspireClient({ baseUrl: "http://w.test", fetch: fakeFetch(200, status) });
  const s = await c.hedgeStatus();
  assert.equal(s.mode, "simulated");
  assert.equal(s.venue, "phoenix-mainnet-prices");
  assert.equal(s.haltReason, null);
});

test("HTTP error carries status and server error", async () => {
  const c = new AspireClient({ baseUrl: "http://w.test", fetch: fakeFetch(400, { error: "bad strike" }) });
  await assert.rejects(c.quote({ side: "call", strike: 70, size: 1, expiry: 1796500000 }), (e: unknown) => {
    assert.ok(e instanceof AspireApiError);
    assert.equal(e.status, 400);
    assert.equal(e.serverError, "bad strike");
    assert.match(e.message, /HTTP 400: bad strike/);
    return true;
  });
});

test("503 with non-JSON body and network failure", async () => {
  const c = new AspireClient({ baseUrl: "http://w.test", fetch: fakeFetch(503, "upstream down") });
  await assert.rejects(c.risk(), (e: unknown) => e instanceof AspireApiError && e.status === 503 && /upstream down/.test(e.message));
  const dead = new AspireClient({
    baseUrl: "http://w.test",
    fetch: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  await assert.rejects(dead.risk(), (e: unknown) => e instanceof AspireApiError && e.status === 0 && /ECONNREFUSED/.test(e.message));
});

test("invalid JSON on 200 is an error", async () => {
  const c = new AspireClient({ baseUrl: "http://w.test", fetch: fakeFetch(200, "<html>") });
  await assert.rejects(c.summary(), /invalid JSON/);
});

test("rfq POSTs a JSON body; acceptRfq POSTs to the quote; getRfq encodes the id", async () => {
  const seen: { url: string; method?: string; body?: string; ct?: string }[] = [];
  const f: FetchLike = async (url, init) => {
    seen.push({ url, method: init?.method, body: init?.body, ct: init?.headers?.["content-type"] });
    return new Response(JSON.stringify({ id: "q1", status: "live" }), { status: 200 });
  };
  const c = new AspireClient({ baseUrl: "http://w.test", fetch: f });
  await c.rfq({ structure: "butterfly", type: "call", strikes: [68, 72, 76], expiry: 1796500000.7, size: 0.5 });
  assert.equal(seen[0].url, "http://w.test/v1/rfq");
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].ct, "application/json");
  assert.deepEqual(JSON.parse(seen[0].body!), { structure: "butterfly", type: "call", strikes: [68, 72, 76], expiry: 1796500000, size: 0.5 });
  await c.acceptRfq("q 1");
  assert.deepEqual([seen[1].url, seen[1].method, seen[1].body], ["http://w.test/v1/rfq/q%201/accept", "POST", undefined]);
  await c.getRfq("q1");
  assert.deepEqual([seen[2].url, seen[2].method], ["http://w.test/v1/rfq/q1", "GET"]);
  assert.throws(() => c.rfq({ structure: "vanilla", type: "put", strikes: [-1], expiry: 1, size: 1 }), /strikes/);
});

test("board GETs /v1/board with optional expiry and size and validates them; signer and best are plain GETs", async () => {
  const seen: string[] = [];
  const f: FetchLike = async (url) => { seen.push(url); return new Response(JSON.stringify({ puts: [], calls: [] }), { status: 200 }); };
  const c = new AspireClient({ baseUrl: "http://w.test", fetch: f });
  await c.board();
  await c.board({ expiry: 1796803200.9, size: 0.25 });
  await c.boardSigner();
  await c.boardBest(0.5);
  assert.deepEqual(seen, ["http://w.test/v1/board", "http://w.test/v1/board?expiry=1796803200&size=0.25", "http://w.test/v1/board/signer", "http://w.test/v1/board/best?size=0.5"]);
  assert.throws(() => c.board({ size: 0 }), /size/);
  assert.throws(() => c.board({ expiry: -1 }), /expiry/);
});

const TAKER = "11111111111111111111111111111111";
const Q = { v: 1 as const, quoteId: "6f1c2a3b-0d4e-4f5a-8b9c-1d2e3f4a5b6c", asset: "SOL" as const, type: "put" as const, strike: 72, expiry: 1796803200, size: 0.1, direction: "sell" as const, premiumUsd: 0.15, validUntil: 1796000120000, signer: "S" };

test("takeBoard POSTs only { quote, signature } to /v1/board/take and validates input", async () => {
  const seen: { url: string; method?: string; body?: string }[] = [];
  const f: FetchLike = async (url, init) => { seen.push({ url, method: init?.method, body: init?.body }); return new Response(JSON.stringify({ quote: Q, next: {} }), { status: 200 }); };
  const c = new AspireClient({ baseUrl: "http://w.test", fetch: f });
  await c.takeBoard({ quote: Q, signature: "sig", taker: TAKER, extra: 1 } as any);
  assert.deepEqual([seen[0].url, seen[0].method], ["http://w.test/v1/board/take", "POST"]);
  assert.deepEqual(JSON.parse(seen[0].body!), { quote: Q, signature: "sig", taker: TAKER });
  assert.throws(() => c.takeBoard({ quote: Q, signature: "", taker: TAKER }), /signature/);
  assert.throws(() => c.takeBoard({ quote: Q, signature: "x", taker: "nope" }), /taker/);
  assert.throws(() => c.takeBoard({ quote: undefined as any, signature: "x", taker: TAKER }), /quote/);
});

test("verifyQuote checks the documented message with Web Crypto; tampering or a different key fails", async () => {
  const { generateKeyPairSync, sign } = await import("node:crypto");
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const enc = (b: Uint8Array) => { let n = BigInt("0x" + Buffer.from(b).toString("hex")); let s = ""; while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; } for (const x of b) { if (x) break; s = "1" + s; } return s; };
  const signer = enc(raw);
  const quote = { ...Q, signer };
  const msg = `aspire-quote:v1|6f1c2a3b-0d4e-4f5a-8b9c-1d2e3f4a5b6c|SOL|put|7200|1796803200|10|sell|150000|1796000120000`;
  assert.equal(quoteMessage(quote), msg);
  const sig = enc(sign(null, Buffer.from(msg), privateKey));
  assert.equal(await verifyQuote(quote, sig, signer), true);
  assert.equal(await verifyQuote({ ...quote, premiumUsd: 0.16 }, sig, signer), false);
  assert.equal(await verifyQuote(quote, sig, enc(Buffer.alloc(32, 7))), false);
  assert.equal(await verifyQuote(quote, "0OIl", signer), false);
  // Non-canonical quotes fail before the signature is even checked: even a signature over THEIR own message is not accepted.
  for (const bad of [{ quoteId: "a|b" }, { quoteId: "x" }, { size: 0.105 }, { premiumUsd: 0.1500004 }, { strike: 72.001 }, { v: 2 }, { asset: "BTC" }, { direction: "buy" }, { type: "x" }, { expiry: 1796803200.5 }]) {
    const q = { ...quote, ...bad } as any;
    const m = `aspire-quote:v1|${q.quoteId}|SOL|${q.type}|${Math.round(q.strike * 100)}|${q.expiry}|${Math.round(q.size * 100)}|sell|${Math.round(q.premiumUsd * 1e6)}|${q.validUntil}`;
    assert.equal(await verifyQuote(q, enc(sign(null, Buffer.from(m), privateKey)), signer), false, JSON.stringify(bad));
    assert.equal(quoteMessage(q), null, JSON.stringify(bad));
  }
});

test("rfq surfaces the server's 409 reason for quote-only structures", async () => {
  const c = new AspireClient({ baseUrl: "http://w.test", fetch: fakeFetch(409, { error: "not executable: quote and risk only" }) });
  await assert.rejects(c.acceptRfq("q1"), (e: unknown) => e instanceof AspireApiError && e.status === 409 && /quote and risk only/.test(e.message));
});
