// Standing quote board: strike selection, per-cell honesty (pool refusal, unpriceable), cache expiry, route.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardStrikes, buildBoard, BoardCache, defaultBoardExpiry, listedExpiries, normalizeBoardSize, BOARD_MAX_CACHED, type Board } from "../src/rfq/board.js";
import { quoteRfq, type RfqRequest } from "../src/rfq/rfq.js";
import { RfqBook } from "../src/rfq/store.js";
import { aspireRoutes } from "../src/http/aspire.js";
import type { PoolState } from "../src/chain/types.js";

const NOW = 1_796_000_000;
const EXP = NOW + 4 * 86400;
const market = { mark: 72.3, takerFee: 0.00035, lotSol: 0.01, maxNotionalUsd: 100 };

function quoter(o: { refuse?: (k: number) => string | null; noIv?: (k: number) => boolean } = {}) {
  return (req: RfqRequest) => {
    const q = quoteRfq(req, {
      spot: 72.3, nowSecs: NOW, market,
      ivs: (_t, k) => (o.noIv?.(k) ? { reason: "need ≥2 venues" } : { fairIv: 0.6, bidIv: 0.54 }),
      poolCheck: (_t, k) => { const r = o.refuse?.(k) ?? null; return r ? { accepted: false, premiumUsd: null, reasons: [r] } : { accepted: true, premiumUsd: 1, reasons: [] }; },
    });
    return q;
  };
}

test("strikes: 5 puts strictly below spot, 5 calls strictly above, $2 steps at spot ~72", () => {
  assert.deepEqual(boardStrikes(72.3), { puts: [72, 70, 68, 66, 64], calls: [74, 76, 78, 80, 82] });
  assert.deepEqual(boardStrikes(73), { puts: [72, 70, 68, 66, 64], calls: [74, 76, 78, 80, 82] });
  assert.deepEqual(boardStrikes(72), { puts: [70, 68, 66, 64, 62], calls: [74, 76, 78, 80, 82] });
  assert.deepEqual(boardStrikes(25.4), { puts: [25, 24, 23, 22, 21], calls: [26, 27, 28, 29, 30] });
});

test("default expiry is a Friday 08:00 UTC at least 2.5 days out", () => {
  for (const ms of [Date.UTC(2026, 11, 4, 12), Date.UTC(2026, 11, 8, 12), Date.UTC(2026, 11, 10, 7)]) {
    const e = defaultBoardExpiry(ms);
    const d = new Date(e * 1000);
    assert.equal(d.getUTCDay(), 5);
    assert.equal(d.getUTCHours(), 8);
    assert.ok(e * 1000 - ms >= 2.5 * 86_400_000);
    assert.ok(e * 1000 - ms < 10 * 86_400_000);
  }
});

test("cells carry prices and deltas only: no ids, nothing stored", () => {
  const b = buildBoard({ expiry: EXP, size: 1, spot: 72.3, nowMs: NOW * 1000 }, quoter());
  assert.equal(b.puts.length, 5);
  assert.equal(b.calls.length, 5);
  assert.ok(b.puts.every((c) => c.type === "put" && c.strike < 72.3 && c.premiumUsd! > 0 && c.accepted));
  assert.ok(b.calls.every((c) => c.type === "call" && c.strike > 72.3 && c.premiumUsd! > 0 && c.accepted));
  assert.ok(b.puts.every((c) => c.deltaSol! > 0) && b.calls.every((c) => c.deltaSol! < 0));
  assert.ok([...b.puts, ...b.calls].every((c) => !("id" in c)));
  assert.equal(b.validUntil, NOW * 1000 + 10_000);
});

test("a cell the pool refuses keeps its price and reason, and is not accepted", () => {
  const b = buildBoard({ expiry: EXP, size: 0.1, spot: 72.3, nowMs: NOW * 1000 }, quoter({ refuse: (k) => (k === 68 ? "premium above the 1.5% cap" : null) }));
  const c = b.puts.find((x) => x.strike === 68)!;
  assert.equal(c.accepted, false);
  assert.deepEqual(c.reasons, ["premium above the 1.5% cap"]);
  assert.ok(c.premiumUsd! > 0);
  assert.equal(b.puts.find((x) => x.strike === 70)!.accepted, true);
});

test("an unpriceable cell returns its reason and does not break the board", () => {
  const b = buildBoard({ expiry: EXP, size: 1, spot: 72.3, nowMs: NOW * 1000 }, quoter({ noIv: (k) => k === 76 }));
  const c = b.calls.find((x) => x.strike === 76)!;
  assert.equal(c.premiumUsd, null);
  assert.equal(c.accepted, false);
  assert.match(c.reasons[0], /need ≥2 venues/);
  assert.equal(b.calls.filter((x) => x.premiumUsd !== null).length, 4);
  // a quoter that throws is also contained
  const t = buildBoard({ expiry: EXP, size: 0.1, spot: 72.3, nowMs: NOW * 1000 }, () => { throw new Error("boom"); });
  assert.equal(t.puts.length + t.calls.length, 10);
  assert.match(t.puts[0].reasons[0], /boom/);
});

test("cache: reuses within 10 s, shares in-flight builds, rebuilds after expiry, keys by size", async () => {
  let t = NOW * 1000, n = 0;
  const cache = new BoardCache(() => t);
  const build = (size = 0.1) => async (): Promise<Board> => (n++, { expiry: EXP, spot: 72, size, generatedAt: t, validUntil: t + 10_000, puts: [], calls: [] });
  const [a, b] = await Promise.all([cache.get(EXP, 0.1, build()), cache.get(EXP, 0.1, build())]);
  assert.equal(a, b);
  assert.equal(n, 1);
  t += 9_000;
  assert.equal(await cache.get(EXP, 0.1, build()), a);
  assert.equal(n, 1);
  await cache.get(EXP, 0.5, build(0.5));
  assert.equal(n, 2);
  t += 2_000; // 11 s old
  const c = await cache.get(EXP, 0.1, build());
  assert.notEqual(c, a);
  assert.equal(n, 3);
  // never served past validUntil even inside the cache window
  const short = new BoardCache(() => t);
  let m = 0;
  const mk = async (): Promise<Board> => (m++, { expiry: EXP, spot: 72, size: 0.1, generatedAt: t, validUntil: t + 3_000, puts: [], calls: [] });
  await short.get(EXP, 0.1, mk);
  t += 4_000;
  await short.get(EXP, 0.1, mk);
  assert.equal(m, 2);
});

test("cache is bounded", async () => {
  const t = NOW * 1000;
  const cache = new BoardCache(() => t);
  let n = 0;
  const mk = (size: number) => async (): Promise<Board> => (n++, { expiry: EXP, spot: 72, size, generatedAt: t, validUntil: t + 10_000, puts: [], calls: [] });
  for (let i = 1; i <= BOARD_MAX_CACHED + 10; i++) await cache.get(EXP, i / 100, mk(i / 100));
  const before = n;
  await cache.get(EXP, (BOARD_MAX_CACHED + 10) / 100, mk(1)); // newest still cached
  assert.equal(n, before);
  await cache.get(EXP, 0.01, mk(0.01)); // oldest was evicted
  assert.equal(n, before + 1);
});

test("size rounds to 0.01 lots within [0.01, 10]; listed expiries are daily + two Fridays", () => {
  assert.equal(normalizeBoardSize(0.104), 0.1);
  assert.equal(normalizeBoardSize(0.2), 0.2);
  for (const bad of [0, 0.004, -1, 10.01, NaN, Infinity]) assert.equal(normalizeBoardSize(bad), null);
  const L = listedExpiries(Date.UTC(2026, 11, 4, 12));
  assert.equal(L.length, 5);
  assert.ok(L.every((e) => new Date(e * 1000).getUTCHours() === 8));
  assert.ok(L.includes(defaultBoardExpiry(Date.UTC(2026, 11, 4, 12))));
  assert.ok(L.includes(defaultBoardExpiry(Date.UTC(2026, 11, 8, 12))));
});

const USD = 1_000_000n;
const pool: PoolState = {
  pubkey: "pool", paused: false, maxPremiumBpsOfNotional: 150, maxOpenNotional: 40n * USD, maxUtilizationBps: 5000, spendWindowSecs: 86400,
  spendWindowStart: NOW - 100, spendWindowCap: 2n * USD, spendWindowSpent: 0n, lendShares: 0n, reservedUsdc: 0n, reservedWsol: 0n, openNotional: 0n,
  usdcVault: 43n * USD, wsolVault: 347_602_904n,
} as PoolState;

const mkApp = (book: RfqBook, now = NOW * 1000) =>
  aspireRoutes({
    keeper: () => null, pool: async () => pool, spot: async () => 72.3, now: () => now, rfq: book,
    price: () => ({ ok: true, fairIv: 0.6, bidIv: 0.54, bidPremium: 50_000, fairPremium: 60_000 } as any),
  });
const takeBody = (o: object) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(o) });

test("route: /board validates, caches, and never touches the RFQ store", async () => {
  const book = new RfqBook(() => NOW * 1000);
  const app = mkApp(book);
  const listedExp = listedExpiries(NOW * 1000)[3];
  assert.equal((await app.request("/board?expiry=abc")).status, 400);
  assert.equal((await app.request(`/board?expiry=${NOW - 5}`)).status, 400);
  assert.equal((await app.request(`/board?expiry=${listedExp + 60}`)).status, 400, "unlisted expiry");
  assert.equal((await app.request(`/board?expiry=${listedExp}&size=0`)).status, 400);
  assert.equal((await app.request(`/board?expiry=${listedExp}&size=500`)).status, 400);
  const r = await app.request(`/board?expiry=${listedExp}&size=0.104`);
  assert.equal(r.status, 200);
  const b: Board = await r.json();
  assert.equal(b.size, 0.1);
  assert.equal(b.puts.length + b.calls.length, 10);
  assert.ok([...b.puts, ...b.calls].every((c) => !("id" in c)));
  // hammer many boards: the store stays empty
  for (let i = 1; i <= 30; i++) await app.request(`/board?expiry=${listedExp}&size=${i / 100}`);
  assert.equal((book as any).q.size, 0);
  const def = await app.request("/board");
  assert.equal(def.status, 200);
  assert.equal(new Date((await def.json()).expiry * 1000).getUTCDay(), 5);
});

test("route: /board/take re-prices one cell, stores a fresh quote per taker, accepts it once", async () => {
  const book = new RfqBook(() => NOW * 1000);
  const app = mkApp(book);
  const expiry = listedExpiries(NOW * 1000)[3];
  const body = { expiry, size: 0.1, type: "put", strike: 70 };
  for (const bad of [{ ...body, type: "x" }, { ...body, strike: -1 }, { ...body, expiry: expiry + 1 }, { ...body, size: 99 }]) {
    assert.equal((await app.request("/board/take", takeBody(bad))).status, 400);
  }
  assert.equal((await app.request("/board/take", { method: "POST", body: "nope" })).status, 400);
  const a = await app.request("/board/take", takeBody(body));
  assert.equal(a.status, 200);
  const aj = await a.json();
  assert.deepEqual(aj.next.plan, { side: "buy", strike: 70, size: 0.1, expiry });
  assert.equal(aj.quote.status, "accepted");
  const bRes = await (await app.request("/board/take", takeBody(body))).json();
  assert.notEqual(bRes.quote.id, aj.quote.id, "each taker gets their own quote");
  assert.equal((await app.request(`/rfq/${aj.quote.id}/accept`, { method: "POST" })).status, 409, "already accepted");
  assert.equal((book as any).q.size, 2, "only takes are stored");
  // a call the pool cannot take now (huge strike far OTM at tiny premium) is refused honestly, not faked
  const far = await app.request("/board/take", takeBody({ ...body, type: "call", strike: 400 }));
  assert.ok([409, 422].includes(far.status));
  assert.match((await far.json()).error, /./);
});
