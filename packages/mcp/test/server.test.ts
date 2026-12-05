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

const RFQ = {
  id: "q1", status: "live", quotedAt: 1796210000000, expiresAt: 1796210030000, acceptedAt: null,
  request: { structure: "butterfly", type: "call", strikes: [68, 72, 76], expiry: 1796500000, size: 0.5, direction: "buy" },
  legs: [], spot: 72, tYears: 0.01, netPremiumUsd: 0.42, fairNetPremiumUsd: 0.3, maxGainUsd: 1.58, maxLossUsd: 0.42, breakevens: [68.84, 75.16],
  requesterDeltaSol: 0.01, aspireDeltaChangeSol: -0.01, hedge: { perpSol: 0.01, lots: 1, notionalUsd: 0.72, feeUsd: 0.0003, capped: false, mark: 72 },
  execution: { onchain: false, network: null, reason: "quote and risk only: Aspire's options program lets the pool buy single puts and calls, so this structure cannot settle on-chain yet" },
};

const seen: string[] = [];
let api: Server;
let client: Client;

const WALLET = "11111111111111111111111111111111";
const SQ = { v: 2, quoteId: "6f1c2a3b-0d4e-4f5a-8b9c-1d2e3f4a5b6c", asset: "SOL", type: "put", strike: 72, expiry: 1796803200, direction: "sell", pricePerSolUsd: 1.481, minSize: 0.05, maxSize: 0.27, capNotionalUsd: 20, spotAtSign: 72.3, validUntil: 1796000120000, signer: "SIGNER1" };
const TAKE = { quote: SQ, signature: "SIG1", takenAt: 1796000000000, size: 0.1, premiumUsd: 0.1481, remainingUsd: 12.8, next: { network: "devnet", plan: { side: "buy", strike: 72, size: 0.1, expiry: 1796803200, premiumUsd: 0.1481, minPremiumBpsPerDay: 25 }, priceNote: "Rounded down to whole bps.", note: "n." } };
const BOARD = {
  expiry: 1796803200, spot: 72.3, generatedAt: 1796000000000, signer: "SIGNER1", liquidityUsd: 20, maxDriftBps: 50, refreshAt: 1796000030000,
  puts: [{ type: "put", strike: 72, pricePerSolUsd: 1.481, accepted: true, reasons: [], capUsd: 20, remainingUsd: 12.8, minSize: 0.05, maxSize: 0.17, quote: SQ, signature: "SIG1" }],
  calls: [{ type: "call", strike: 74, pricePerSolUsd: 0.937, accepted: false, reasons: ["open notional cap"], capUsd: 20, remainingUsd: 20, minSize: 0.05, maxSize: 0.27 }, { type: "call", strike: 76, pricePerSolUsd: null, accepted: false, reasons: ["need ≥2 venues"], capUsd: 20, remainingUsd: 20, minSize: 0.05, maxSize: 0.26 }],
};
let lastTakeBody = "";

before(async () => {
  api = createHttpServer((req, res) => {
    seen.push(req.url ?? "");
    const u = new URL(req.url ?? "/", "http://x");
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (u.pathname === "/v1/quote") return u.searchParams.get("strike") === "1" ? send(400, { error: "strike out of range" }) : send(200, QUOTE);
    if (u.pathname === "/v1/rfq" && req.method === "POST") return send(200, RFQ);
    if (u.pathname === "/v1/board") return send(200, BOARD);
    if (u.pathname === "/v1/board/take" && req.method === "POST") {
      let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { lastTakeBody = b; send(200, TAKE); }); return;
    }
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

test("lists the tools with simulated/rules notes; request_rfq and take_board_quote (they store quotes) are not read-only", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["get_board", "get_quote", "hedge_status", "pool_risk", "request_rfq", "risk_summary", "take_board_quote"]);
  for (const t of tools) {
    assert.match(t.description ?? "", /simulated at Phoenix mainnet/i, t.name);
    assert.match(t.description ?? "", /not from an LLM/, t.name);
    assert.equal(t.annotations?.readOnlyHint, t.name !== "request_rfq" && t.name !== "take_board_quote", t.name);
    assert.equal(t.annotations?.destructiveHint, false, t.name);
  }
  const q = tools.find((t) => t.name === "get_quote")!;
  assert.deepEqual(Object.keys(q.inputSchema.properties ?? {}).sort(), ["expiry_unix_secs", "side", "size", "strike"]);
});

test("request_rfq POSTs /v1/rfq and states the quote-only limit", async () => {
  const r = await client.callTool({ name: "request_rfq", arguments: { structure: "butterfly", type: "call", strikes: [68, 72, 76], expiry_unix_secs: 1796500000, size: 0.5 } });
  assert.ok(!r.isError, text(r));
  const line = text(r).split("\n")[0];
  assert.match(line, /^RFQ q1 .*buy 0\.5 SOL butterfly \(calls\) 68\/72\/76: you pay \$0\.42/);
  assert.match(line, /Max gain \$1\.58, max loss \$0\.42/);
  assert.match(line, /Not executable on-chain: quote and risk only/);
});

test("get_board calls /v1/board and lists takeable, refused and unpriced cells", async () => {
  const r = await client.callTool({ name: "get_board", arguments: { expiry_unix_secs: 1796803200 } });
  assert.ok(!r.isError, text(r));
  const lines = text(r).split("\n");
  assert.match(lines[0], /1\/3 strikes have signed liquidity \(\$20\.00 of notional per strike, price must stay within 0\.5% of spot/);
  assert.match(lines[1], /put \$72\.00: you receive \$1\.48 per SOL \(signed, take 0\.05 to 0\.17 SOL, \$12\.80 of \$20\.00 liquidity left, firm until 2026-/);
  assert.match(lines[2], /call \$74\.00: you receive \$0\.94 per SOL \(not takeable: open notional cap\)/);
  assert.match(lines[3], /unpriced \(not takeable: need ≥2 venues\)/);
  assert.ok(seen.includes("/v1/board?expiry=1796803200"));
});

test("take_board_quote POSTs the signed quote and reports the signed price and plan", async () => {
  const r = await client.callTool({ name: "take_board_quote", arguments: { quote: SQ, signature: "SIG1", taker: WALLET, size: 0.1 } });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(JSON.parse(lastTakeBody), { quote: SQ, signature: "SIG1", taker: WALLET, size: 0.1 });
  assert.match(text(r), /Taken at the signed price: you receive \$0\.15 for 0\.1 SOL put \$72\.00\. \$12\.80 of liquidity is left.*buy plan at \$72\.00.*25 bps\/day.*Rounded down/);
  const bad = await client.callTool({ name: "take_board_quote", arguments: { quote: { ...SQ, pricePerSolUsd: -1 }, signature: "x", taker: WALLET, size: 0.1 } });
  assert.equal(bad.isError, true);
  const noTaker = await client.callTool({ name: "take_board_quote", arguments: { quote: SQ, signature: "x", size: 0.1 } });
  assert.equal(noTaker.isError, true);
  const badWallet = await client.callTool({ name: "take_board_quote", arguments: { quote: SQ, signature: "x", taker: "nope", size: 0.1 } });
  assert.equal(badWallet.isError, true);
  const noSize = await client.callTool({ name: "take_board_quote", arguments: { quote: SQ, signature: "x", taker: WALLET } });
  assert.equal(noSize.isError, true);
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
