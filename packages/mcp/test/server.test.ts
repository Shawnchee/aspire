import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttpServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";

const QUOTE = {
  side: "put", strike: 70, size: 0.5, expiry: 1796500000, spot: 72.37, iv: 0.62, tYears: 0.009,
  fairPremiumUsd: 0.41, premiumUsd: 0.35, capUsd: 0.525, capped: false,
  deltaPerUnit: -0.31, poolDeltaChangeSol: 0.345, hedgeChangeSol: -0.345,
  accepted: true, reasons: [], quotedAt: 1796210000000,
};
const RISK = {
  complete: true, deltaSol: 0.3476, deltaUsd: 25.16, spot: 72.37, freeWsolSol: 0.3476, wsolReceivableSol: 0,
  putLegsSol: 0, callLegsSol: 0, legs: [], warnings: [], at: 1796210000,
  target: { targetSol: -0.3476, uncappedSol: -0.3476, capped: false },
};
const STATUS = {
  mode: "simulated", venue: "phoenix-mainnet-prices", symbol: "SOL", mark: 72.34, oracle: 72.37, fundingRateAnnual: 0.0844,
  position: { sizeSol: -0.35, entryPrice: 72.1, notionalUsd: 25.3 }, poolDeltaSol: 0.3476, targetSol: -0.3476, netDeltaSol: -0.0024,
  config: { hedgeRatio: 1, bandSol: 0.05, maxNotionalUsd: 100, lotSol: 0.01, takerFee: 0.00035, dryRun: true },
  halted: false, haltReason: null, killSwitch: false,
  pnl: { poolPricePnlUsd: -1.2, hedgePricePnlUsd: 1.15, fundingUsd: 0.01, feesUsd: -0.02, hedgePnlUsd: 1.14, unhedgedPnlUsd: -1.2, hedgedPnlUsd: -0.06, premiumPaidUsd: 0 },
  fills: 3, startedAt: 1796200000000, updatedAt: 1796210000000,
};

const seen: string[] = [];
let api: Server;
let client: Client;

before(async () => {
  api = createHttpServer((req, res) => {
    seen.push(req.url ?? "");
    const u = new URL(req.url ?? "/", "http://x");
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (u.pathname === "/v1/quote") return u.searchParams.get("strike") === "1" ? send(400, { error: "strike out of range" }) : send(200, QUOTE);
    if (u.pathname === "/v1/risk") return send(200, RISK);
    if (u.pathname === "/v1/hedge/status") return send(200, STATUS);
    if (u.pathname === "/v1/summary") return send(200, { text: "Pool is long 0.35 SOL, hedged.", at: 1 });
    send(404, { error: "not found" });
  });
  await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
  const { port } = api.address() as AddressInfo;

  const server = createServer({ apiUrl: `http://127.0.0.1:${port}` });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(ct);
});

after(async () => {
  await client?.close();
  await new Promise((r) => api.close(r));
});

const text = (r: unknown) => ((r as { content: { text: string }[] }).content[0]?.text ?? "");

test("lists the four read-only tools with simulated/rules notes", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["get_quote", "hedge_status", "pool_risk", "risk_summary"]);
  for (const t of tools) {
    assert.match(t.description ?? "", /simulated at Phoenix mainnet/i, t.name);
    assert.match(t.description ?? "", /not from an LLM/, t.name);
    assert.equal(t.annotations?.readOnlyHint, true, t.name);
  }
  const q = tools.find((t) => t.name === "get_quote")!;
  assert.deepEqual(Object.keys(q.inputSchema.properties ?? {}).sort(), ["expiry_unix_secs", "side", "size", "strike"]);
});

test("get_quote calls /v1/quote and returns summary + JSON", async () => {
  const r = await client.callTool({ name: "get_quote", arguments: { side: "put", strike: 70, size: 0.5, expiry_unix_secs: 1796500000 } });
  assert.ok(!r.isError);
  const t = text(r);
  assert.match(t.split("\n")[0], /^Pool would pay \$0\.35 for 0\.5 SOL put @ \$70/);
  assert.deepEqual(JSON.parse(t.slice(t.indexOf("{"))), QUOTE);
  assert.ok(seen.includes("/v1/quote?side=put&strike=70&size=0.5&expiry=1796500000"));
});

test("get_quote surfaces server errors as isError", async () => {
  const r = await client.callTool({ name: "get_quote", arguments: { side: "call", strike: 1, size: 1, expiry_unix_secs: 1796500000 } });
  assert.equal(r.isError, true);
  assert.match(text(r), /HTTP 400: strike out of range/);
});

test("get_quote validates input", async () => {
  const r = await client.callTool({ name: "get_quote", arguments: { side: "straddle", strike: 70, size: 1, expiry_unix_secs: 1 } }).catch((e: Error) => ({ isError: true, content: [{ text: e.message }] }));
  assert.equal(r.isError, true);
});

test("pool_risk, hedge_status, risk_summary", async () => {
  assert.match(text(await client.callTool({ name: "pool_risk", arguments: {} })), /^Pool delta \+0\.3476 SOL/);
  const h = text(await client.callTool({ name: "hedge_status", arguments: {} }));
  assert.match(h, /^\[SIMULATED at phoenix-mainnet-prices\]/);
  assert.match(h, /"mode": "simulated"/);
  const s = text(await client.callTool({ name: "risk_summary", arguments: {} }));
  assert.match(s, /^Pool is long 0\.35 SOL, hedged\./);
  assert.match(s, /simulated/);
});
