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

test("cells carry prices and deltas; no signer means nothing is signed", () => {
  const b = buildBoard({ expiry: EXP, size: 1, spot: 72.3, nowMs: NOW * 1000 }, quoter());
  assert.equal(b.puts.length, 5);
  assert.equal(b.calls.length, 5);
  assert.ok(b.puts.every((c) => c.type === "put" && c.strike < 72.3 && c.premiumUsd! > 0 && c.accepted));
  assert.ok(b.calls.every((c) => c.type === "call" && c.strike > 72.3 && c.premiumUsd! > 0 && c.accepted));
  assert.ok(b.puts.every((c) => c.deltaSol! > 0) && b.calls.every((c) => c.deltaSol! < 0));
  assert.ok([...b.puts, ...b.calls].every((c) => !("quote" in c)), "pricing-only builds sign nothing");
  assert.equal(b.refreshAt, NOW * 1000 + 30_000);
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

test("cache: reuses within 30 s, shares in-flight builds, rebuilds after expiry, keys by size", async () => {
  let t = NOW * 1000, n = 0;
  const cache = new BoardCache(() => t);
  const build = (size = 0.1) => async (): Promise<Board> => (n++, { expiry: EXP, spot: 72, size, generatedAt: t, signer: "S", refreshAt: t + 30_000, puts: [], calls: [] });
  const [a, b] = await Promise.all([cache.get(EXP, 0.1, build()), cache.get(EXP, 0.1, build())]);
  assert.equal(a, b);
  assert.equal(n, 1);
  t += 29_000;
  assert.equal(await cache.get(EXP, 0.1, build()), a);
  assert.equal(n, 1);
  await cache.get(EXP, 0.5, build(0.5));
  assert.equal(n, 2);
  t += 2_000; // 31 s old
  const c = await cache.get(EXP, 0.1, build());
  assert.notEqual(c, a);
  assert.equal(n, 3);
  // never served past refreshAt even inside the cache window
  const short = new BoardCache(() => t);
  let m = 0;
  const mk = async (): Promise<Board> => (m++, { expiry: EXP, spot: 72, size: 0.1, generatedAt: t, signer: "S", refreshAt: t + 3_000, puts: [], calls: [] });
  await short.get(EXP, 0.1, mk);
  t += 4_000;
  await short.get(EXP, 0.1, mk);
  assert.equal(m, 2);
});

test("cache is bounded", async () => {
  const t = NOW * 1000;
  const cache = new BoardCache(() => t);
  let n = 0;
  const mk = (size: number) => async (): Promise<Board> => (n++, { expiry: EXP, spot: 72, size, generatedAt: t, signer: "S", refreshAt: t + 30_000, puts: [], calls: [] });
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

import { QuoteSigner, SignedQuoteStore, quoteMessage, loadQuoteSigner, clampTtlSecs, signedQuotaPerBoard, type SignedQuoteBody } from "../src/rfq/signer.js";
import { pickBestExpiry } from "../src/rfq/board.js";
import { createPublicKey, verify as nodeVerify } from "node:crypto";
import { utils } from "@anchor-lang/core";

const b58 = utils.bytes.bs58;
const SIGNER = new QuoteSigner(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
const T0 = NOW * 1000;
const clock = { t: T0 };
const state = { pool: pool as PoolState | null, ivBid: 50_000 };
const SECRET = "worker-secret";
const mkApp = (book = new RfqBook(() => clock.t), store = new SignedQuoteStore(() => clock.t), ttl = 120, takeLimit = 1000, globalLimit = 1000) =>
  aspireRoutes({
    keeper: () => null, pool: async () => state.pool, spot: async () => 72.3, now: () => clock.t, rfq: book, signer: SIGNER, quoteTtlSecs: ttl, signedQuotes: store, takePerIpPerMinute: takeLimit, takeGlobalPerMinute: globalLimit, sharedSecret: SECRET,
    price: () => ({ ok: true, fairIv: 0.6, bidIv: 0.54, bidPremium: state.ivBid, fairPremium: 60_000 } as any),
  });
const post = (path: string, body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const TAKER = QuoteSigner.ephemeral().publicKey;
const takeReq = (c: { quote: SignedQuoteBody; signature: string }, taker: string | null = TAKER, ip = "1.2.3.4", trusted = true) =>
  ({ ...post("/board/take", { quote: c.quote, signature: c.signature, ...(taker === null ? {} : { taker }) }), headers: { "content-type": "application/json", "x-client-ip": ip, ...(trusted ? { authorization: `Bearer ${SECRET}` } : {}) } });
const getBoard = async (app: ReturnType<typeof mkApp>, size = 0.1) => {
  const expiry = listedExpiries(clock.t)[3];
  return (await (await app.request(`/board?expiry=${expiry}&size=${size}`)).json()) as Board;
};

test("sign/verify round trip; message matches the documented format (checked with independent code)", () => {
  const { quote, signature } = SIGNER.signQuote({ type: "put", strike: 66, expiry: EXP, size: 0.1, premiumUsd: 0.2776, validUntil: T0 + 120_000, quoteId: "11111111-2222-3333-4444-555555555555" });
  assert.equal(SIGNER.verifyQuote(quote, signature), true);
  // Independent check: build the documented string by hand and verify with only Node crypto and the raw public key.
  const msg = `aspire-quote:v1|11111111-2222-3333-4444-555555555555|SOL|put|6600|${EXP}|10|sell|277600|${T0 + 120_000}`;
  assert.equal(quoteMessage(quote), msg);
  const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(b58.decode(quote.signer))]);
  assert.equal(nodeVerify(null, Buffer.from(msg), createPublicKey({ key: spki, format: "der", type: "spki" }), Buffer.from(b58.decode(signature))), true);
  assert.equal(nodeVerify(null, Buffer.from(msg.replace("|277600|", "|277700|")), createPublicKey({ key: spki, format: "der", type: "spki" }), Buffer.from(b58.decode(signature))), false);
  // another key, or a changed field, does not verify
  assert.equal(QuoteSigner.ephemeral().verifyQuote(quote, signature), false);
  assert.equal(SIGNER.verifyQuote({ ...quote, premiumUsd: 0.3 }, signature), false);
  assert.equal(SIGNER.verifyQuote(quote, "not-base58-0OIl"), false);
});

test("non-canonical quotes never sign or verify (bad uuid, separators, sub-lot size, sub-micro premium, wrong constants)", () => {
  const good = { type: "put" as const, strike: 66, expiry: EXP, size: 0.1, premiumUsd: 0.2776, validUntil: T0 + 120_000 };
  const { quote, signature } = SIGNER.signQuote(good);
  for (const bad of [
    { quoteId: "a|b" }, { quoteId: "not-a-uuid" }, { size: 0.105 }, { strike: 66.005 }, { premiumUsd: 0.2776004 }, { premiumUsd: 0 },
    { expiry: EXP + 0.5 }, { validUntil: 1e21 }, { v: 2 }, { asset: "BTC" }, { direction: "buy" }, { type: "straddle" },
  ]) {
    assert.equal(SIGNER.verifyQuote({ ...quote, ...bad } as any, signature), false, JSON.stringify(bad));
    assert.equal(quoteMessage({ ...quote, ...bad }), null, JSON.stringify(bad));
  }
  assert.throws(() => SIGNER.signQuote({ ...good, size: 0.105 }), /non-canonical/);
  assert.throws(() => SIGNER.signQuote({ ...good, quoteId: "x|y" }), /non-canonical/);
});

test("signer key parsing: 32-byte seed as base58 or JSON array; wrong length and forbidden keys are refused", () => {
  const seed = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
  assert.equal(QuoteSigner.parse(b58.encode(seed)).publicKey, SIGNER.publicKey);
  assert.equal(QuoteSigner.parse(JSON.stringify([...seed])).publicKey, SIGNER.publicKey);
  assert.throws(() => QuoteSigner.parse(JSON.stringify([1, 2, 3])));
  assert.throws(() => loadQuoteSigner(b58.encode(seed), [SIGNER.publicKey]), /keeper or a maker/);
  assert.throws(() => loadQuoteSigner("garbage!!", []), /not a valid 32-byte seed/);
  assert.equal(loadQuoteSigner(undefined).ephemeral, true);
  assert.equal(clampTtlSecs(undefined), 120);
  assert.equal(clampTtlSecs("5"), 30);
  assert.equal(clampTtlSecs(9999), 300);
});

test("route: signer endpoint, board signs only takeable cells, validates, and never touches the RFQ book", async () => {
  clock.t = T0; state.pool = pool; state.ivBid = 50_000;
  const book = new RfqBook(() => clock.t);
  const app = mkApp(book);
  const sg = await (await app.request("/board/signer")).json();
  assert.deepEqual([sg.publicKey, sg.scheme], [SIGNER.publicKey, "ed25519"]);
  assert.match(sg.message, /^aspire-quote:v1\|/);
  const listedExp = listedExpiries(clock.t)[3];
  assert.equal((await app.request("/board?expiry=abc")).status, 400);
  assert.equal((await app.request(`/board?expiry=${listedExp + 60}`)).status, 400, "unlisted expiry");
  assert.equal((await app.request(`/board?expiry=${listedExp}&size=500`)).status, 400);
  const b = await getBoard(app);
  assert.equal(b.signer, SIGNER.publicKey);
  const cells = [...b.puts, ...b.calls];
  assert.equal(cells.length, 10);
  for (const c of cells) {
    if (c.accepted) {
      assert.ok(c.quote && c.signature, "takeable cells are signed");
      assert.equal(c.quote!.premiumUsd, c.premiumUsd);
      assert.equal(c.quote!.validUntil, T0 + 120_000);
      assert.equal(SIGNER.verifyQuote(c.quote!, c.signature!), true);
    } else assert.ok(!c.quote && !c.signature && c.reasons.length);
  }
  assert.ok(cells.some((c) => c.accepted));
  assert.equal((book as any).q.size, 0, "board never writes to the RFQ book");
});

function firstSigned(b: Board) { const c = [...b.puts, ...b.calls].find((x) => x.quote)!; return { quote: c.quote!, signature: c.signature! }; }

test("take: signed price honoured, single use (409), tampered premium (401), unknown id (404), malformed (400)", async () => {
  clock.t = T0; state.pool = pool; state.ivBid = 50_000;
  const app = mkApp();
  const s = firstSigned(await getBoard(app));
  assert.equal((await app.request("/board/take", post("/board/take", "nope"))).status, 400);
  assert.equal((await app.request("/board/take", post("x", { quote: { v: 1 }, signature: "x" }))).status, 400);
  const tampered = { quote: { ...s.quote, premiumUsd: s.quote.premiumUsd + 1 }, signature: s.signature };
  assert.equal((await app.request("/board/take", takeReq(tampered))).status, 401);
  assert.equal((await app.request("/board/take", takeReq({ quote: { ...s.quote, signer: "x" }, signature: s.signature }))).status, 401);
  const other = QuoteSigner.ephemeral().signQuote({ type: "put", strike: 66, expiry: EXP, size: 0.1, premiumUsd: 1, validUntil: T0 + 60_000 });
  assert.equal((await app.request("/board/take", takeReq(other))).status, 401, "signed by someone else");
  const ok = await app.request("/board/take", takeReq(s));
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.quote.premiumUsd, s.quote.premiumUsd, "exactly the signed premium");
  assert.equal(body.next.plan.premiumUsd, s.quote.premiumUsd);
  assert.ok(body.next.plan.minPremiumBpsPerDay >= 1);
  assert.match(body.next.priceNote, /whole bps/);
  assert.equal((await app.request("/board/take", takeReq(s))).status, 409, "second take");
  // a validly signed quote the store never issued
  const ghost = SIGNER.signQuote({ type: "put", strike: 66, expiry: EXP, size: 0.1, premiumUsd: 0.2, validUntil: T0 + 60_000 });
  assert.equal((await app.request("/board/take", takeReq(ghost))).status, 404);
});

test("take: expired quote returns 410", async () => {
  clock.t = T0; state.pool = pool; state.ivBid = 50_000;
  const app = mkApp();
  const s = firstSigned(await getBoard(app));
  clock.t = T0 + 120_000;
  assert.equal((await app.request("/board/take", takeReq(s))).status, 410);
  clock.t = T0;
});

test("take: pool cap breached after signing returns 409 and does not re-price", async () => {
  clock.t = T0; state.pool = pool; state.ivBid = 50_000;
  const app = mkApp();
  const s = firstSigned(await getBoard(app));
  state.pool = { ...pool, openNotional: 39n * USD }; // caps changed after signing
  state.ivBid = 1; // and the market moved: a re-price would give a very different premium
  const r = await app.request("/board/take", takeReq(s));
  assert.equal(r.status, 409);
  const j = await r.json();
  assert.match(j.error, /pool cannot take/);
  assert.ok(j.reasons.some((x: string) => /open notional/.test(x)));
  assert.equal(j.next, undefined);
  // capacity back: the same quote is still takeable at the same signed premium (a refusal does not consume it)
  state.pool = pool;
  const again = await app.request("/board/take", takeReq(s));
  assert.equal(again.status, 200);
  assert.equal((await again.json()).quote.premiumUsd, s.quote.premiumUsd);
  state.ivBid = 50_000;
});

test("a fresh board is signed every 30 s; the older quote stays takeable for its own TTL", async () => {
  clock.t = T0; state.pool = pool; state.ivBid = 50_000;
  const app = mkApp();
  const b1 = await getBoard(app);
  clock.t = T0 + 10_000;
  assert.equal((await getBoard(app)).generatedAt, b1.generatedAt, "shared inside 30 s");
  clock.t = T0 + 31_000;
  const b2 = await getBoard(app);
  assert.notEqual(b2.generatedAt, b1.generatedAt);
  assert.notEqual(firstSigned(b2).quote.quoteId, firstSigned(b1).quote.quoteId);
  assert.equal((await app.request("/board/take", takeReq(firstSigned(b1)))).status, 200, "older quote still firm");
  clock.t = T0;
});

test("signed store: only expired quotes are purged; a live quote is never evicted; a full board refuses with a reason", async () => {
  let t = T0;
  const store = new SignedQuoteStore(() => t, 4, 3);
  const mk = (validUntil: number) => SIGNER.signQuote({ type: "put", strike: 66, expiry: EXP, size: 0.1, premiumUsd: 0.2, validUntil });
  const add = (q: ReturnType<typeof mk>, board: string) => store.add(q.quote, q.signature, board);
  const a = mk(T0 + 10_000), b = mk(T0 + 50_000), c = mk(T0 + 90_000), d = mk(T0 + 90_000), e = mk(T0 + 90_000);
  assert.deepEqual([add(a, "A"), add(b, "A"), add(c, "A")].map((r) => r.ok), [true, true, true]);
  // board A's quota (3) is full of live quotes: refuse, evict nothing, say why
  const r1 = add(d, "A");
  assert.equal(r1.ok, false);
  assert.match((r1 as { reason: string }).reason, /quota is full of live quotes/);
  for (const q of [a, b, c]) assert.ok(store.get(q.quote.quoteId), "no live quote evicted");
  // taken quotes are not evicted either
  store.get(a.quote.quoteId)!.takenAt = t;
  assert.equal(add(d, "A").ok, false);
  // once `a` expires it is purged to make room; the others stay
  t = T0 + 20_000;
  assert.equal(add(d, "A").ok, true);
  assert.equal(store.get(a.quote.quoteId), undefined);
  assert.ok(store.get(b.quote.quoteId) && store.get(c.quote.quoteId));
  // another board fills the store (cap 4); a further quote is refused (store full of live quotes), nothing is evicted
  assert.equal(add(e, "B").ok, true);
  const f = mk(T0 + 90_000);
  const r2 = add(f, "C");
  assert.equal(r2.ok, false);
  assert.match((r2 as { reason: string }).reason, /store is full of live quotes/);
  assert.ok(store.get(e.quote.quoteId) && store.get(d.quote.quoteId));
  // quota sizing: ceil(TTL / 30 s) x 10 cells + one more board's worth of headroom
  assert.equal(signedQuotaPerBoard(120), 50);
  assert.equal(signedQuotaPerBoard(300), 110);
  assert.equal(signedQuotaPerBoard(30), 20);
});

test("signing is limited to one rebuild per (expiry, size) per 30 s, even if cache entries are evicted; indicative sizes never push signed boards out", async () => {
  clock.t = T0; state.pool = pool; state.ivBid = 50_000;
  const store = new SignedQuoteStore(() => clock.t);
  const app = mkApp(new RfqBook(() => clock.t), store);
  const first = await getBoard(app, 0.1);
  const n = store.size;
  assert.ok(n > 0);
  // hammer 40 other (indicative) sizes: far more than the cache cap
  for (let i = 1; i <= 40; i++) await getBoard(app, 1 + i / 100 > 10 ? 2 : 0.3 + i / 100);
  const again = await getBoard(app, 0.1);
  assert.equal(again.generatedAt, first.generatedAt, "signed board still served from its own cache");
  assert.equal(store.size, n, "no extra signing happened");
  // after 30 s a fresh set is signed, once
  clock.t = T0 + 31_000;
  const next = await getBoard(app, 0.1);
  assert.notEqual(next.generatedAt, first.generatedAt);
  assert.equal(store.size, 2 * n);
  // live quotes from the first set are all still takeable
  const old = [...first.puts, ...first.calls].filter((x) => x.quote);
  assert.ok(old.length && old.every((x) => store.get(x.quote!.quoteId)));
  clock.t = T0;
});

test("route: only 0.1, 0.25, 0.5 and 1 SOL are signed; other sizes are indicative with a note; a full store says so on the board", async () => {
  clock.t = T0; state.pool = pool; state.ivBid = 50_000;
  const app = mkApp();
  const odd = await getBoard(app, 0.3);
  assert.ok([...odd.puts, ...odd.calls].every((x) => !x.quote && !x.signature));
  assert.match(odd.notice!, /indicative only: quotes are signed for sizes 0\.1, 0\.25, 0\.5, 1 SOL/);
  assert.ok([...odd.puts, ...odd.calls].some((x) => x.accepted && /indicative only/.test(x.reasons[0])), "priced but not signed, reason shown");
  for (const size of [0.1, 0.25]) assert.ok([...(await getBoard(app, size)).puts].some((x) => x.quote), `size ${size}`);
  for (const size of [0.5, 1]) assert.ok(!/indicative only/.test((await getBoard(app, size)).notice ?? ""), `size ${size} is a signed size (this pool just has no room for it)`);
  // a store too small for even one board: cells that would be signed carry the reason, not silence
  const tiny = new SignedQuoteStore(() => clock.t, 2, 2);
  const app2 = mkApp(new RfqBook(() => clock.t), tiny);
  const bd = await getBoard(app2, 0.25);
  assert.equal([...bd.puts, ...bd.calls].filter((x) => x.quote).length, 2, "a build never evicts its own quotes");
  assert.ok([...bd.puts, ...bd.calls].filter((x) => x.quote).every((x) => tiny.get(x.quote!.quoteId)), "every quote on the board is takeable");
  assert.match(bd.notice!, /quota|store is full/);
  assert.ok([...bd.puts, ...bd.calls].some((x) => x.accepted && !x.quote && /not signed/.test(x.reasons[0])));
});

test("take: taker wallet is required, validated, recorded and returned", async () => {
  clock.t = T0; state.pool = pool; state.ivBid = 50_000;
  const store = new SignedQuoteStore(() => clock.t);
  const app = mkApp(new RfqBook(() => clock.t), store);
  const s = firstSigned(await getBoard(app));
  assert.equal((await app.request("/board/take", takeReq(s, null))).status, 400, "taker missing");
  assert.equal((await app.request("/board/take", takeReq(s, "not a wallet"))).status, 400);
  assert.equal((await app.request("/board/take", takeReq(s, "1111111"))).status, 400, "base58 but not 32 bytes");
  const ok = await app.request("/board/take", takeReq(s));
  assert.equal(ok.status, 200);
  const j = await ok.json();
  assert.equal(j.taker, TAKER);
  assert.equal(j.next.plan.owner, TAKER);
  assert.equal(store.get(s.quote.quoteId)!.taker, TAKER);
});

test("take rate limit: per IP only when the request carries the worker secret; spoofed IPs share one bucket; a global cap applies", async () => {
  clock.t = T0; state.pool = pool; state.ivBid = 50_000;
  const app = mkApp(new RfqBook(() => clock.t), new SignedQuoteStore(() => clock.t), 120, 3, 1000);
  const s = firstSigned(await getBoard(app));
  const bad = (ip: string, trusted: boolean) => app.request("/board/take", takeReq(s, "nope", ip, trusted)); // 400s still count as attempts
  // untrusted callers (no secret) cannot pick their bucket by spoofing X-Client-IP
  for (let i = 0; i < 3; i++) assert.equal((await bad(`9.9.9.${i}`, false)).status, 400);
  assert.equal((await bad("9.9.9.99", false)).status, 429);
  // trusted (proxy) callers are limited per forwarded IP: 1.1.1.1 exhausts its 3, 2.2.2.2 is untouched
  for (let i = 0; i < 3; i++) assert.equal((await bad("1.1.1.1", true)).status, 400);
  assert.equal((await bad("1.1.1.1", true)).status, 429);
  assert.equal((await bad("2.2.2.2", true)).status, 400);
  // global cap: 5 attempts a minute in total
  const g = mkApp(new RfqBook(() => clock.t), new SignedQuoteStore(() => clock.t), 120, 100, 5);
  const gs = firstSigned(await getBoard(g));
  const codes: number[] = [];
  for (let i = 0; i < 7; i++) codes.push((await g.request("/board/take", takeReq(gs, "nope", `3.3.3.${i}`, true))).status);
  assert.deepEqual(codes, [400, 400, 400, 400, 400, 429, 429]);
  clock.t = T0 + 61_000; // the window passes
  assert.equal((await g.request("/board/take", takeReq(gs, "nope", "3.3.3.1", true))).status, 400);
  clock.t = T0;
});

test("take: uses the stored quote only; a submitted copy that differs or is non-canonical is refused", async () => {
  clock.t = T0; state.pool = pool; state.ivBid = 50_000;
  const app = mkApp();
  const s = firstSigned(await getBoard(app));
  for (const bad of [{ size: s.quote.size + 0.01 }, { strike: s.quote.strike + 1 }, { premiumUsd: s.quote.premiumUsd * 2 }, { expiry: s.quote.expiry + 86400 }, { validUntil: s.quote.validUntil + 1e6 }, { premiumUsd: 0.12345678 }, { quoteId: s.quote.quoteId + "|x" }]) {
    assert.equal((await app.request("/board/take", takeReq({ quote: { ...s.quote, ...bad } as SignedQuoteBody, signature: s.signature }))).status, 401, JSON.stringify(bad));
  }
  const ok = await (await app.request("/board/take", takeReq(s))).json();
  assert.deepEqual(ok.quote, s.quote, "response carries the stored quote");
});

test("best expiry: most takeable cells wins, ties go to the default Friday, nothing priced falls back", async () => {
  const now = Date.UTC(2026, 11, 4, 12);
  const L = listedExpiries(now);
  const def = defaultBoardExpiry(now);
  const counts = (n: number[]) => L.map((expiry, i) => ({ expiry, accepted: n[i], total: 10 }));
  const best = pickBestExpiry(now, counts([1, 2, 3, 4, 6]));
  assert.deepEqual([best.expiry, best.accepted, best.fallback], [L[4], 6, false]);
  const tie = pickBestExpiry(now, L.map((expiry) => ({ expiry, accepted: 5, total: 10 })));
  assert.equal(tie.expiry, def);
  const none = pickBestExpiry(now, counts([0, 0, 0, 0, 0]));
  assert.deepEqual([none.expiry, none.fallback], [def, true]);
  // route: board without expiry and /board/best agree
  clock.t = T0; state.pool = pool; state.ivBid = 50_000;
  const app = mkApp();
  const bj = await (await app.request("/board/best?size=0.1")).json();
  assert.ok(listedExpiries(clock.t).includes(bj.expiry));
  assert.equal(bj.byExpiry.length, 5);
  const def2 = await (await app.request("/board")).json();
  assert.equal(def2.expiry, bj.expiry);
  assert.equal((await app.request("/board/best?size=0")).status, 400);
});
