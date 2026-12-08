// Standing quote board: strike selection, per-cell honesty (pool refusal, unpriceable), cache expiry, route.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardStrikes, buildBoard, BoardCache, defaultBoardExpiry, listedExpiries, normalizeBoardSize, BOARD_MAX_CACHED, type Board, type BoardParams } from "../src/rfq/board.js";
import { quoteRfq, type RfqRequest } from "../src/rfq/rfq.js";
import { RfqBook } from "../src/rfq/store.js";
import { aspireRoutes } from "../src/http/aspire.js";
import type { PoolState } from "../src/chain/types.js";

const NOW = 1_796_000_000;
const EXP = NOW + 4 * 86400;
const market = { mark: 72.3, takerFee: 0.00035, lotSol: 0.01, maxNotionalUsd: 100 };

const bp = (o: Partial<BoardParams> = {}): BoardParams => ({ expiry: EXP, spot: 72.3, nowMs: NOW * 1000, minSize: 0.05, maxTake: 1, capUsd: 20, maxDriftBps: 50, remainingUsd: () => 20, ...o });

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

test("cells carry a price per SOL, a size range and liquidity; no signer means nothing is signed", () => {
  const b = buildBoard(bp({ minSize: 0.5, remainingUsd: () => 100 }), quoter());
  assert.equal(b.puts.length, 5);
  assert.equal(b.calls.length, 5);
  assert.ok(b.puts.every((c) => c.type === "put" && c.strike < 72.3 && c.pricePerSolUsd! > 0 && c.accepted));
  assert.ok(b.calls.every((c) => c.type === "call" && c.strike > 72.3 && c.pricePerSolUsd! > 0 && c.accepted));
  assert.ok([...b.puts, ...b.calls].every((c) => !("quote" in c)), "pricing-only builds sign nothing");
  assert.equal(b.refreshAt, NOW * 1000 + 30_000);
  assert.deepEqual([b.liquidityUsd, b.maxDriftBps], [20, 50]);
  const c72 = b.puts.find((c) => c.strike === 72)!;
  assert.deepEqual([c72.minSize, c72.maxSize, c72.capUsd, c72.remainingUsd], [0.5, 1, 20, 100]);
});

test("max size is the lesser of the per-take cap and what the strike's liquidity allows; no room means 'liquidity used'", () => {
  const b = buildBoard(bp({ remainingUsd: (_t, k) => (k === 70 ? 3 : k === 68 ? 100 : 20) }), quoter());
  assert.equal(b.puts.find((c) => c.strike === 68)!.maxSize, 1, "capped at 1 SOL per take");
  assert.equal(b.puts.find((c) => c.strike === 72)!.maxSize, 0.27, "$20 / $72 = 0.27 SOL");
  const used = b.puts.find((c) => c.strike === 70)!; // $3 < 0.05 SOL x $70 = $3.50
  assert.equal(used.accepted, false);
  assert.deepEqual(used.reasons, ["liquidity used"]);
  assert.equal(used.remainingUsd, 3);
  assert.equal(b.puts.find((c) => c.strike === 72)!.accepted, true);
});

test("the signed price is the lower per-SOL price of the smallest and the largest take, and never above 150 bps of the strike", () => {
  const signed: any[] = [];
  const stub = (netPerSol: (size: number) => number) => (req: RfqRequest) => ({ netPremiumUsd: -netPerSol(req.size) * req.size, execution: { onchain: true, pool: { accepted: true, premiumUsd: null, reasons: [] }, reason: "" } }) as any;
  const sign = (c: any) => { signed.push(c); return { quote: c, signature: "s" } as any; };
  buildBoard(bp(), stub((size) => (size < 0.1 ? 0.4 : 0.3)), sign); // dearer at the small size: the large size sets the price
  assert.ok(signed.every((c) => c.pricePerSolUsd === 0.3 && c.minSize === 0.05));
  signed.length = 0;
  buildBoard(bp(), stub(() => 100), sign); // absurdly dear: clamped to 1.5% of strike per SOL, exactly
  const p72 = signed.find((c) => c.type === "put" && c.strike === 72);
  assert.equal(Math.round(p72.pricePerSolUsd * 1e6), 7200 * 150);
  assert.equal(p72.pricePerSolUsd, 1.08);
  assert.equal(p72.spotAtSign, 72.3);
  assert.equal(p72.capNotionalUsd, 20);
  assert.equal(p72.maxSize, 0.27);
});

test("a cell the pool refuses keeps its price and reason, and is not accepted", () => {
  const b = buildBoard(bp(), quoter({ refuse: (k) => (k === 68 ? "premium above the 1.5% cap" : null) }));
  const c = b.puts.find((x) => x.strike === 68)!;
  assert.equal(c.accepted, false);
  assert.deepEqual(c.reasons, ["premium above the 1.5% cap"]);
  assert.ok(c.pricePerSolUsd! > 0);
  assert.equal(b.puts.find((x) => x.strike === 70)!.accepted, true);
});

test("an unpriceable cell returns its reason and does not break the board", () => {
  const b = buildBoard(bp({ minSize: 0.5, remainingUsd: () => 100 }), quoter({ noIv: (k) => k === 76 }));
  const c = b.calls.find((x) => x.strike === 76)!;
  assert.equal(c.pricePerSolUsd, null);
  assert.equal(c.accepted, false);
  assert.match(c.reasons[0], /need ≥2 venues/);
  assert.equal(b.calls.filter((x) => x.pricePerSolUsd !== null).length, 4);
  // a quoter that throws is also contained
  const t = buildBoard(bp(), () => { throw new Error("boom"); });
  assert.equal(t.puts.length + t.calls.length, 10);
  assert.match(t.puts[0].reasons[0], /boom/);
});

const mkBoard = (t: number, expiry = EXP): Board => ({ expiry, spot: 72, generatedAt: t, signer: "S", liquidityUsd: 20, maxDriftBps: 50, refreshAt: t + 30_000, puts: [], calls: [] });

test("cache: reuses within 30 s, shares in-flight builds, rebuilds after expiry, keys by expiry", async () => {
  let t = NOW * 1000, n = 0;
  const cache = new BoardCache(() => t);
  const build = (expiry = EXP) => async (): Promise<Board> => (n++, mkBoard(t, expiry));
  const [a, b] = await Promise.all([cache.get(EXP, build()), cache.get(EXP, build())]);
  assert.equal(a, b);
  assert.equal(n, 1);
  t += 29_000;
  assert.equal(await cache.get(EXP, build()), a);
  assert.equal(n, 1);
  await cache.get(EXP + 86_400, build(EXP + 86_400));
  assert.equal(n, 2);
  t += 2_000; // 31 s old
  const c = await cache.get(EXP, build());
  assert.notEqual(c, a);
  assert.equal(n, 3);
  // never served past refreshAt even inside the cache window
  const short = new BoardCache(() => t);
  let m = 0;
  const mk = async (): Promise<Board> => (m++, { ...mkBoard(t), refreshAt: t + 3_000 });
  await short.get(EXP, mk);
  t += 4_000;
  await short.get(EXP, mk);
  assert.equal(m, 2);
});

test("cache is bounded", async () => {
  const t = NOW * 1000;
  const cache = new BoardCache(() => t);
  let n = 0;
  const mk = (e: number) => async (): Promise<Board> => (n++, mkBoard(t, e));
  for (let i = 1; i <= BOARD_MAX_CACHED + 10; i++) await cache.get(EXP + i, mk(EXP + i));
  const before = n;
  await cache.get(EXP + BOARD_MAX_CACHED + 10, mk(1)); // newest still cached
  assert.equal(n, before);
  await cache.get(EXP + 1, mk(EXP + 1)); // oldest was evicted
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
import { LiquidityLedger, bucketKey } from "../src/rfq/liquidity.js";
import { clearReservations } from "../src/rfq/reservations.js";
import { takePremiumMicro, takeNotionalCents } from "@aspire/shared/quote";
import { createPublicKey, verify as nodeVerify } from "node:crypto";
import { utils } from "@anchor-lang/core";

const b58 = utils.bytes.bs58;
const SIGNER = new QuoteSigner(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
const T0 = NOW * 1000;
const clock = { t: T0 };
const state = { pool: pool as PoolState | null, ivBid: 50_000, spot: 72.3 };
const SECRET = "worker-secret";
const mkApp = (o: Partial<Parameters<typeof aspireRoutes>[0]> = {}) => {
  clearReservations();
  return aspireRoutes({
    keeper: () => null, pool: async () => state.pool, spot: async () => state.spot, now: () => clock.t, rfq: new RfqBook(() => clock.t), signer: SIGNER, quoteTtlSecs: 120,
    signedQuotes: new SignedQuoteStore(() => clock.t), takePerIpPerMinute: 1000, takeGlobalPerMinute: 1000, sharedSecret: SECRET,
    price: () => ({ ok: true, fairIv: 0.6, bidIv: 0.54, bidPremium: state.ivBid, fairPremium: 60_000 } as any),
    ...o,
  });
};
const reset = () => { clock.t = T0; state.pool = pool; state.ivBid = 50_000; state.spot = 72.3; };
const post = (path: string, body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const wallet = () => QuoteSigner.ephemeral().publicKey;
type Signed = { quote: SignedQuoteBody; signature: string };
const takeReq = (c: Signed, o: { taker?: string | null; size?: unknown; ip?: string; trusted?: boolean } = {}) => {
  const { taker = wallet(), ip = "1.2.3.4", trusted = true } = o;
  const size = "size" in o ? o.size : 0.1;
  return { ...post("/board/take", { quote: c.quote, signature: c.signature, ...(taker === null ? {} : { taker }), ...(size === undefined ? {} : { size }) }), headers: { "content-type": "application/json", "x-client-ip": ip, ...(trusted ? { authorization: `Bearer ${SECRET}` } : {}) } };
};
const getBoard = async (app: ReturnType<typeof mkApp>) => {
  const expiry = listedExpiries(clock.t)[3];
  return (await (await app.request(`/board?expiry=${expiry}`)).json()) as Board;
};
function cellAt(b: Board, type: "put" | "call", strike: number): Signed & { remainingUsd: number } {
  const c = [...b.puts, ...b.calls].find((x) => x.type === type && x.strike === strike)!;
  assert.ok(c.quote && c.signature, `${type} ${strike} is signed`);
  return { quote: c.quote!, signature: c.signature!, remainingUsd: c.remainingUsd };
}
function firstSigned(b: Board): Signed { const c = [...b.puts, ...b.calls].find((x) => x.quote)!; return { quote: c.quote!, signature: c.signature! }; }
const take = (app: ReturnType<typeof mkApp>, s: Signed, o: Parameters<typeof takeReq>[1] = {}) => app.request("/board/take", takeReq(s, o));

const BASE = { type: "put" as const, strike: 66, expiry: EXP, pricePerSolUsd: 0.2776, minSize: 0.05, maxSize: 0.3, capNotionalUsd: 19.8, spotAtSign: 72.3, validUntil: T0 + 120_000, quoteId: "11111111-2222-3333-4444-555555555555" };

test("sign/verify round trip; message matches the documented v2 format (checked with independent code)", () => {
  const { quote, signature } = SIGNER.signQuote(BASE);
  assert.equal(quote.v, 2);
  assert.equal(SIGNER.verifyQuote(quote, signature), true);
  // Independent check: build the documented string by hand and verify with only Node crypto and the raw public key.
  const msg = `aspire-quote:v2|11111111-2222-3333-4444-555555555555|SOL|put|6600|${EXP}|sell|277600|5|30|1980|7230|${T0 + 120_000}`;
  assert.equal(quoteMessage(quote), msg);
  const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(b58.decode(quote.signer))]);
  const pub = createPublicKey({ key: spki, format: "der", type: "spki" });
  assert.equal(nodeVerify(null, Buffer.from(msg), pub, Buffer.from(b58.decode(signature))), true);
  assert.equal(nodeVerify(null, Buffer.from(msg.replace("|277600|", "|277700|")), pub, Buffer.from(b58.decode(signature))), false);
  // another key, or a changed field, does not verify
  assert.equal(QuoteSigner.ephemeral().verifyQuote(quote, signature), false);
  for (const bad of [{ pricePerSolUsd: 0.3 }, { capNotionalUsd: 25 }, { maxSize: 0.31 }, { minSize: 0.06 }, { spotAtSign: 72.31 }]) assert.equal(SIGNER.verifyQuote({ ...quote, ...bad }, signature), false, JSON.stringify(bad));
  assert.equal(SIGNER.verifyQuote(quote, "not-base58-0OIl"), false);
  // shared integer helpers
  assert.equal(takePremiumMicro(277_600, 10), 27_760);
  assert.equal(takePremiumMicro(277_601, 5), 13_880, "floor");
  assert.equal(takeNotionalCents(7_200, 10), 720);
  assert.equal(takeNotionalCents(7_201, 5), 361, "ceil");
});

test("non-canonical quotes never sign or verify (bad uuid, min>max, sub-cent spot, sub-lot sizes, sub-micro price, wrong constants)", () => {
  const { quote, signature } = SIGNER.signQuote(BASE);
  for (const bad of [
    { quoteId: "a|b" }, { quoteId: "not-a-uuid" }, { minSize: 0.31 }, { maxSize: 0.305 }, { minSize: 0.055 }, { strike: 66.005 }, { spotAtSign: 72.305 }, { capNotionalUsd: 19.805 },
    { capNotionalUsd: 0 }, { pricePerSolUsd: 0.2776004 }, { pricePerSolUsd: 0 }, { expiry: EXP + 0.5 }, { validUntil: 1e21 }, { v: 1 }, { asset: "BTC" }, { direction: "buy" }, { type: "straddle" },
  ]) {
    assert.equal(SIGNER.verifyQuote({ ...quote, ...bad } as any, signature), false, JSON.stringify(bad));
    assert.equal(quoteMessage({ ...quote, ...bad }), null, JSON.stringify(bad));
  }
  assert.throws(() => SIGNER.signQuote({ ...BASE, minSize: 0.4 }), /non-canonical/);
  assert.throws(() => SIGNER.signQuote({ ...BASE, spotAtSign: 72.301 }), /non-canonical/);
  assert.throws(() => SIGNER.signQuote({ ...BASE, quoteId: "x|y" }), /non-canonical/);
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

test("ledger: bucket remaining, per-taker total, pending across buckets, window expiry, synchronous reserve", () => {
  let t = 0;
  const l = new LiquidityLedger(() => t, 900_000, 2000);
  const A = bucketKey(EXP, "put", 7200), B = bucketKey(EXP, "call", 7400);
  assert.equal(l.remainingCents(A), 2000);
  assert.notEqual(l.reserve(A, "w1", 720, 100), null);
  assert.notEqual(l.reserve(A, "w2", 720, 200), null);
  assert.equal(l.reserve(A, "w1", 720, 300), null, "only 560 left");
  assert.equal(l.reserve(A, "w1", 0, 1), null);
  assert.deepEqual([l.remainingCents(A), l.takerCents(A, "w1"), l.takerCents(A, "w2"), l.remainingCents(B)], [560, 720, 720, 2000]);
  l.reserve(B, "w1", 100, 50);
  assert.deepEqual(l.pending(), { notionalCents: 1540, premiumMicro: 350 });
  t = 899_999;
  assert.equal(l.remainingCents(A), 560);
  t = 900_000; // exactly one window later: the fills have gone on-chain (or died)
  assert.deepEqual([l.remainingCents(A), l.pending()], [2000, { notionalCents: 0, premiumMicro: 0 }]);
});

test("ledger: an unused fill frees its liquidity at releaseAt; a confirmed one counts for the full window", () => {
  let t = 0;
  const l = new LiquidityLedger(() => t, 900_000, 2000);
  const A = bucketKey(EXP, "put", 7200);
  l.reserve(A, "walkaway", 720, 100, 420_000);
  const used = l.reserve(A, "real", 720, 100, 420_000)!;
  l.confirm(used);
  t = 419_999;
  assert.equal(l.remainingCents(A), 560);
  t = 420_000;
  assert.equal(l.remainingCents(A), 1280, "the walk-away fill is released; the confirmed one stays");
  assert.equal(l.confirm(1), false, "a released fill cannot be confirmed later");
  t = 900_000;
  assert.equal(l.remainingCents(A), 2000);
});

test("route: signer endpoint, board signs only takeable cells, validates, and never touches the RFQ book", async () => {
  reset();
  const book = new RfqBook(() => clock.t);
  const app = mkApp({ rfq: book });
  const sg = await (await app.request("/board/signer")).json();
  assert.deepEqual([sg.publicKey, sg.scheme], [SIGNER.publicKey, "ed25519"]);
  assert.match(sg.message, /^aspire-quote:v2\|/);
  const listedExp = listedExpiries(clock.t)[3];
  assert.equal((await app.request("/board?expiry=abc")).status, 400);
  assert.equal((await app.request(`/board?expiry=${listedExp + 60}`)).status, 400, "unlisted expiry");
  const b = await getBoard(app);
  assert.equal(b.signer, SIGNER.publicKey);
  assert.deepEqual([b.liquidityUsd, b.maxDriftBps], [20, 50]);
  assert.equal("size" in b, false);
  const cells = [...b.puts, ...b.calls];
  assert.equal(cells.length, 10);
  for (const c of cells) {
    assert.deepEqual([c.capUsd, c.minSize], [20, 0.05]);
    if (c.accepted) {
      assert.ok(c.quote && c.signature, "takeable cells are signed");
      assert.equal(c.quote!.pricePerSolUsd, c.pricePerSolUsd);
      assert.equal(c.quote!.validUntil, T0 + 120_000);
      assert.equal(c.quote!.spotAtSign, 72.3);
      assert.deepEqual([c.quote!.minSize, c.quote!.maxSize, c.quote!.capNotionalUsd], [c.minSize, c.maxSize, c.remainingUsd]);
      assert.ok(c.quote!.maxSize * c.strike <= 20 + 1e-9);
      assert.equal(SIGNER.verifyQuote(c.quote!, c.signature!), true);
    } else assert.ok(!c.quote && !c.signature && c.reasons.length);
  }
  assert.ok(cells.some((c) => c.accepted));
  assert.equal((book as any).q.size, 0, "board never writes to the RFQ book");
});

test("take: many takers fill one signed price at their own size; the cap holds (third take 409)", async () => {
  reset();
  const app = mkApp();
  const s = cellAt(await getBoard(app), "put", 72);
  const r1 = await take(app, s, { size: 0.1 });
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  const price = Math.round(s.quote.pricePerSolUsd * 1e6);
  assert.equal(j1.premiumUsd, takePremiumMicro(price, 10) / 1e6, "premium = floor(price x size)");
  assert.equal(j1.size, 0.1);
  assert.equal(j1.remainingUsd, 12.8);
  assert.equal(j1.next.plan.premiumUsd, j1.premiumUsd);
  assert.equal(j1.next.plan.size, 0.1);
  assert.ok(j1.next.plan.minPremiumBpsPerDay >= 1);
  // The program's check (math::premium_meets_min): premium x (1 - fee) x 86400 >= notional x minBps x secsToExpiry, in integers.
  const premMicro = BigInt(takePremiumMicro(price, 10)), notionalMicro = BigInt(Math.floor(72 * 0.1 * 1e6));
  const secs = BigInt(s.quote.expiry - Math.floor(Date.now() / 1000));
  assert.ok(premMicro * 9000n * 86400n >= notionalMicro * BigInt(j1.next.plan.minPremiumBpsPerDay) * secs * 1n, "the signed premium, net of the 10% fee, meets the plan minimum on-chain");
  assert.match(j1.next.priceNote, /whole bps/);
  const r2 = await take(app, s, { size: 0.1 }); // same quote, another wallet: not single use
  assert.equal(r2.status, 200);
  assert.equal((await r2.json()).remainingUsd, 5.6);
  const r3 = await take(app, s, { size: 0.1 });
  assert.equal(r3.status, 409);
  assert.match((await r3.json()).error, /liquidity used/);
  assert.equal((await take(app, s, { size: 0.05 })).status, 200, "a smaller take still fits ($3.60 of $5.60)");
});

test("take: size must be a whole number of lots inside the quote's min and max (400)", async () => {
  reset();
  const app = mkApp();
  const s = cellAt(await getBoard(app), "put", 72); // 0.05 .. 0.27
  assert.equal(s.quote.maxSize, 0.27);
  for (const size of [0.04, 0.28, 1, 0.105, 0.1000001, -0.1, 0, "0.1", null, NaN]) assert.equal((await take(app, s, { size })).status, 400, String(size));
  assert.equal((await app.request("/board/take", takeReq(s, { size: undefined }))).status, 400, "size missing");
  assert.equal((await take(app, s, { size: 0.05 })).status, 200);
  assert.equal((await take(app, s, { size: 0.27 })).status, 409, "inside the signed range but the bucket (and the 50% share) cannot cover it: 409, not 400");
});

test("take: tampered price or cap (401), unknown id (404), malformed (400), signed by someone else (401)", async () => {
  reset();
  const app = mkApp();
  const s = firstSigned(await getBoard(app));
  assert.equal((await app.request("/board/take", post("/board/take", "nope"))).status, 400);
  assert.equal((await app.request("/board/take", post("x", { quote: { v: 2 }, signature: "x", size: 0.1 }))).status, 400);
  for (const bad of [{ pricePerSolUsd: s.quote.pricePerSolUsd * 2 }, { capNotionalUsd: s.quote.capNotionalUsd + 5 }, { maxSize: s.quote.maxSize + 0.5 }, { minSize: 0.01 }, { spotAtSign: s.quote.spotAtSign + 1 }, { signer: "x" }]) {
    assert.equal((await take(app, { quote: { ...s.quote, ...bad }, signature: s.signature })).status, 401, JSON.stringify(bad));
  }
  const other = QuoteSigner.ephemeral().signQuote(BASE);
  assert.equal((await take(app, other)).status, 401, "signed by someone else");
  const ghost = SIGNER.signQuote({ ...BASE, quoteId: "99999999-2222-3333-4444-555555555555" }); // validly signed, never issued
  assert.equal((await take(app, ghost, { size: 0.1 })).status, 404);
  assert.equal((await take(app, s)).status, 200);
});

test("take: uses the stored quote only; a submitted copy that differs or is non-canonical is refused", async () => {
  reset();
  const app = mkApp();
  const s = firstSigned(await getBoard(app));
  for (const bad of [{ strike: s.quote.strike + 1 }, { expiry: s.quote.expiry + 86400 }, { validUntil: s.quote.validUntil + 1e6 }, { pricePerSolUsd: 0.12345678 }, { quoteId: s.quote.quoteId + "|x" }, { v: 1 }]) {
    assert.equal((await take(app, { quote: { ...s.quote, ...bad } as SignedQuoteBody, signature: s.signature })).status, 401, JSON.stringify(bad));
  }
  const ok = await (await take(app, s)).json();
  assert.deepEqual(ok.quote, s.quote, "response carries the stored quote");
});

test("take: expired quote returns 410", async () => {
  reset();
  const app = mkApp();
  const s = firstSigned(await getBoard(app));
  clock.t = T0 + 120_000;
  assert.equal((await take(app, s)).status, 410);
  clock.t = T0;
});

test("take: pool cap breached after signing returns 409, does not re-price, and a refusal uses no liquidity", async () => {
  reset();
  const app = mkApp();
  const s = cellAt(await getBoard(app), "put", 72);
  state.pool = { ...pool, openNotional: 39n * USD }; // caps changed after signing
  const r = await take(app, s);
  assert.equal(r.status, 409);
  const j = await r.json();
  assert.match(j.error, /pool cannot take/);
  assert.ok(j.reasons.some((x: string) => /open notional/.test(x)));
  assert.equal(j.next, undefined);
  state.pool = pool; // capacity back: the same quote is still takeable at the same signed price
  const again = await take(app, s);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).remainingUsd, 12.8, "only the successful take used liquidity");
});

test("take: the pool's own price falling below the signed price is refused (409), not honoured", async () => {
  reset();
  const app = mkApp();
  const s = cellAt(await getBoard(app), "put", 72);
  state.ivBid = 1;
  const r = await take(app, s);
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /below the signed price/);
});

test("take: spot drift guard: 0.4% passes, 0.6% is refused (409)", async () => {
  reset();
  const app = mkApp();
  const s = cellAt(await getBoard(app), "put", 72);
  state.spot = 72.3 * 1.006;
  const bad = await take(app, s, { size: 0.05 });
  assert.equal(bad.status, 409);
  assert.match((await bad.json()).error, /moved 60 bps/);
  state.spot = 72.3 * 0.994;
  assert.equal((await take(app, s, { size: 0.05 })).status, 409, "down 0.6% too");
  state.spot = 72.3 * 1.004;
  assert.equal((await take(app, s, { size: 0.05 })).status, 200);
  state.spot = 72.3 * 0.996;
  assert.equal((await take(app, s, { size: 0.05 })).status, 200);
});

test("a fresh board is signed every 30 s but shares the bucket: new cap = what is left; the old quote drains the same bucket", async () => {
  reset();
  const app = mkApp();
  const b1 = await getBoard(app);
  clock.t = T0 + 10_000;
  assert.equal((await getBoard(app)).generatedAt, b1.generatedAt, "shared inside 30 s");
  const s1 = cellAt(b1, "put", 72);
  assert.equal((await take(app, s1, { size: 0.1 })).status, 200);
  clock.t = T0 + 31_000;
  const b2 = await getBoard(app);
  assert.notEqual(b2.generatedAt, b1.generatedAt);
  const s2 = cellAt(b2, "put", 72);
  assert.notEqual(s2.quote.quoteId, s1.quote.quoteId);
  assert.equal(s2.quote.capNotionalUsd, 12.8, "re-signing did not reset the bucket");
  assert.equal(s2.quote.maxSize, 0.17);
  assert.equal(b2.puts.find((c) => c.strike === 72)!.remainingUsd, 12.8);
  assert.equal((await take(app, s1, { size: 0.1 })).status, 200, "older quote still firm, drains the same bucket");
  assert.equal(b2.puts.find((c) => c.strike === 72)!.remainingUsd, 12.8, "(the cached copy is untouched)");
  const r = await take(app, s2, { size: 0.1 }); // 5.6 left
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /liquidity used/);
  clock.t = T0;
});

test("liquidity returns: a fill whose plan is never used frees up after the quote expires (+5 min)", async () => {
  reset();
  const app = mkApp();
  const s = cellAt(await getBoard(app), "put", 72);
  for (let i = 0; i < 2; i++) assert.equal((await take(app, s, { size: 0.13 })).status, 200); // 2 x $9.36
  assert.equal((await take(app, s, { size: 0.05 })).status, 409);
  clock.t = T0 + 60_000;
  assert.equal((await getBoard(app)).puts.find((c) => c.strike === 72)!.remainingUsd, 1.28);
  clock.t = T0 + 931_000; // unused fills released, and a fresh board is signed
  const b = await getBoard(app);
  assert.equal(b.puts.find((c) => c.strike === 72)!.remainingUsd, 20);
  assert.equal((await take(app, cellAt(b, "put", 72), { size: 0.05 })).status, 200);
  clock.t = T0;
});

test("pending fills are subtracted from the pool's headroom, even on other strikes", async () => {
  reset();
  state.pool = { ...pool, openNotional: 28n * USD, usdcVault: 100n * USD }; // $12 of open-notional headroom
  const app = mkApp();
  const b = await getBoard(app);
  const a = cellAt(b, "put", 72), o = cellAt(b, "put", 70);
  assert.equal(a.remainingUsd, 12, "sign-time liquidity is clamped by headroom");
  assert.equal((await take(app, a, { size: 0.1 })).status, 200); // $7.20: on-chain notional is still 28, the pool check cannot see it
  const r = await take(app, o, { size: 0.1 }); // $7.00 > 12 - 7.20
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /no room/);
  assert.equal((await take(app, o, { size: 0.05 })).status, 200, "$3.50 fits in the $4.80 left");
});

test("per-taker share: one wallet may hold at most half of a strike's liquidity", async () => {
  reset();
  const app = mkApp();
  const s = cellAt(await getBoard(app), "put", 72);
  const w = wallet();
  assert.equal((await take(app, s, { taker: w, size: 0.1 })).status, 200); // $7.20 of $10
  const r = await take(app, s, { taker: w, size: 0.05 }); // +$3.60 = $10.80
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /at most 50%/);
  assert.equal((await take(app, s, { taker: wallet(), size: 0.05 })).status, 200, "another wallet is unaffected");
});

test("a retake of the same (taker, type, strike, size) replaces the older reservation and does not double-count", async () => {
  reset();
  const app = mkApp();
  const s = cellAt(await getBoard(app), "put", 72);
  const w = wallet();
  assert.equal((await take(app, s, { taker: w, size: 0.05 })).status, 200);
  const r = await take(app, s, { taker: w, size: 0.05 }); // e.g. the first transaction failed in the wallet
  assert.equal(r.status, 200, "the retry is accepted");
  assert.equal(cellAt(await getBoard(app), "put", 72).remainingUsd, 16.4, "only one $3.60 fill counts");
  assert.equal((await take(app, s, { taker: w, size: 0.06 })).status, 200, "a different size is a different plan");
});

test("two concurrent takes on the last liquidity: exactly one succeeds", async () => {
  reset();
  const app = mkApp({ liquidityUsd: 10, takerShareBps: 10_000 });
  const s = cellAt(await getBoard(app), "put", 72); // $10 bucket, a 0.1 take is $7.20
  const rs = await Promise.all([take(app, s, { size: 0.1 }), take(app, s, { size: 0.1 })]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  const rs2 = await Promise.all(Array.from({ length: 6 }, () => take(app, s, { size: 0.05 }))); // $2.80 left: $3.60 never fits
  assert.ok(rs2.every((r) => r.status === 409));
});

test("zero premium is refused; a price above 150 bps of notional is refused even if signed", async () => {
  reset();
  const store = new SignedQuoteStore(() => clock.t);
  const app = mkApp({ signedQuotes: store });
  const mk = (o: object) => { const q = SIGNER.signQuote({ ...BASE, strike: 72, maxSize: 0.27, capNotionalUsd: 20, validUntil: T0 + 120_000, quoteId: undefined, ...o } as any); assert.ok(store.add(q.quote, q.signature, String(EXP)).ok); return q; };
  const tiny = mk({ pricePerSolUsd: 0.000001 }); // 1 micro-USD per SOL: floor(1 x 5 / 100) = 0
  const r = await take(app, tiny, { size: 0.05 });
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /rounds to zero/);
  const dear = mk({ pricePerSolUsd: 1.09 }); // 1.5% of $72 is $1.08 per SOL
  const r2 = await take(app, dear, { size: 0.05 });
  assert.equal(r2.status, 409);
  assert.match((await r2.json()).error, /above the pool's cap/);
});

test("GET /board shows liquidity falling after a take", async () => {
  reset();
  const app = mkApp();
  const expiry = listedExpiries(clock.t)[3];
  const b = await getBoard(app);
  const s = cellAt(b, "put", 72);
  assert.equal(s.remainingUsd, 20);
  assert.equal((await take(app, s, { size: 0.1 })).status, 200);
  const after = (await (await app.request(`/board?expiry=${expiry}`)).json()) as Board;
  assert.equal(after.generatedAt, b.generatedAt, "same cached board");
  assert.equal(after.puts.find((c) => c.strike === 72)!.remainingUsd, 12.8);
  assert.equal(after.puts.find((c) => c.strike === 70)!.remainingUsd, 20, "other strikes untouched");
});

test("signed store: only expired quotes are purged; a live quote is never evicted; a full board refuses with a reason", async () => {
  let t = T0;
  const store = new SignedQuoteStore(() => t, 4, 3);
  const mk = (validUntil: number) => SIGNER.signQuote({ ...BASE, validUntil, quoteId: undefined });
  const add = (q: ReturnType<typeof mk>, board: string) => store.add(q.quote, q.signature, board);
  const a = mk(T0 + 10_000), b = mk(T0 + 50_000), c = mk(T0 + 90_000), d = mk(T0 + 90_000), e = mk(T0 + 90_000);
  assert.deepEqual([add(a, "A"), add(b, "A"), add(c, "A")].map((r) => r.ok), [true, true, true]);
  // board A's quota (3) is full of live quotes: refuse, evict nothing, say why
  const r1 = add(d, "A");
  assert.equal(r1.ok, false);
  assert.match((r1 as { reason: string }).reason, /quota is full of live quotes/);
  for (const q of [a, b, c]) assert.ok(store.get(q.quote.quoteId), "no live quote evicted");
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

test("signing is limited to one rebuild per expiry per 30 s, however often the board is fetched", async () => {
  reset();
  const store = new SignedQuoteStore(() => clock.t);
  const app = mkApp({ signedQuotes: store });
  const first = await getBoard(app);
  const n = store.size;
  assert.ok(n > 0);
  for (let i = 0; i < 40; i++) await getBoard(app);
  assert.equal((await getBoard(app)).generatedAt, first.generatedAt, "served from cache");
  assert.equal(store.size, n, "no extra signing happened");
  clock.t = T0 + 31_000; // after 30 s a fresh set is signed, once
  const next = await getBoard(app);
  assert.notEqual(next.generatedAt, first.generatedAt);
  assert.equal(store.size, 2 * n);
  const old = [...first.puts, ...first.calls].filter((x) => x.quote);
  assert.ok(old.length && old.every((x) => store.get(x.quote!.quoteId)), "live quotes from the first set are all still takeable");
  clock.t = T0;
});

test("a store too small for a board says so: cells carry the reason, a build never evicts its own quotes", async () => {
  reset();
  const tiny = new SignedQuoteStore(() => clock.t, 2, 2);
  const app = mkApp({ signedQuotes: tiny });
  const bd = await getBoard(app);
  assert.equal([...bd.puts, ...bd.calls].filter((x) => x.quote).length, 2);
  assert.ok([...bd.puts, ...bd.calls].filter((x) => x.quote).every((x) => tiny.get(x.quote!.quoteId)), "every quote on the board is takeable");
  assert.match(bd.notice!, /quota|store is full/);
  assert.ok([...bd.puts, ...bd.calls].some((x) => x.accepted && !x.quote && /not signed/.test(x.reasons[0])));
});

test("take: taker wallet is required, validated and returned", async () => {
  reset();
  const app = mkApp();
  const s = firstSigned(await getBoard(app));
  assert.equal((await take(app, s, { taker: null })).status, 400, "taker missing");
  assert.equal((await take(app, s, { taker: "not a wallet" })).status, 400);
  assert.equal((await take(app, s, { taker: "1111111" })).status, 400, "base58 but not 32 bytes");
  const w = wallet();
  const ok = await take(app, s, { taker: w });
  assert.equal(ok.status, 200);
  const j = await ok.json();
  assert.equal(j.taker, w);
  assert.equal(j.next.plan.owner, w);
});

test("take rate limit: per IP only when the request carries the worker secret; spoofed IPs share one bucket; a global cap applies", async () => {
  reset();
  const app = mkApp({ takePerIpPerMinute: 3 });
  const s = firstSigned(await getBoard(app));
  const bad = (ip: string, trusted: boolean) => take(app, s, { taker: "nope", ip, trusted }); // 400s still count as attempts
  // untrusted callers (no secret) cannot pick their bucket by spoofing X-Client-IP
  for (let i = 0; i < 3; i++) assert.equal((await bad(`9.9.9.${i}`, false)).status, 400);
  assert.equal((await bad("9.9.9.99", false)).status, 429);
  // trusted (proxy) callers are limited per forwarded IP: 1.1.1.1 exhausts its 3, 2.2.2.2 is untouched
  for (let i = 0; i < 3; i++) assert.equal((await bad("1.1.1.1", true)).status, 400);
  assert.equal((await bad("1.1.1.1", true)).status, 429);
  assert.equal((await bad("2.2.2.2", true)).status, 400);
  // global cap: 5 attempts a minute in total
  const g = mkApp({ takePerIpPerMinute: 100, takeGlobalPerMinute: 5 });
  const gs = firstSigned(await getBoard(g));
  const codes: number[] = [];
  for (let i = 0; i < 7; i++) codes.push((await take(g, gs, { taker: "nope", ip: `3.3.3.${i}` })).status);
  assert.deepEqual(codes, [400, 400, 400, 400, 400, 429, 429]);
  clock.t = T0 + 61_000; // the window passes
  assert.equal((await take(g, gs, { taker: "nope", ip: "3.3.3.1" })).status, 400);
  clock.t = T0;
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
  reset();
  const app = mkApp();
  const bj = await (await app.request("/board/best?size=0.1")).json();
  assert.ok(listedExpiries(clock.t).includes(bj.expiry));
  assert.equal(bj.byExpiry.length, 5);
  const def2 = await (await app.request("/board")).json();
  assert.equal(def2.expiry, bj.expiry);
  assert.equal((await app.request("/board/best?size=0")).status, 400);
});
