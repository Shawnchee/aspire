import { test } from "node:test";
import assert from "node:assert/strict";
import { addReservation, hasReservation } from "../src/rfq/reservations.js";
import { Keeper } from "../src/keeper/index.js";

const plan: any = { pubkey: "P", owner: "W", side: "Sell", quick: false, targetStrike: 66_000_000n, exitStrike: 66_000_000n, sizeTotal: 100_000_000n, sizeFilled: 0n, createdAt: Math.floor(Date.now() / 1000) };
const desk = () => ({ final: { status: "open", proposal: { action: "open", strike: "66000000", size: "100000000", expiry: 1_796_544_000, auction_secs: 300, premium_start: "137648", premium_floor: "68824", rationale: "desk" } } }) as any;

test("board quote: the round uses the signed expiry and premium, once; other plans keep the desk proposal", () => {
  addReservation({ taker: "W", type: "call", strike: 66, size: 0.1, expiry: 1_797_062_400, premiumUsd: 0.098765, premiumMicro: 98_765, validUntil: Date.now() + 60_000, takenAt: Date.now() });
  const other = desk();
  Keeper.prototype.applyBoardQuote.call({}, { ...plan, owner: "X" }, other);
  assert.equal(other.final.proposal.expiry, 1_796_544_000);
  const r = desk();
  Keeper.prototype.applyBoardQuote.call({}, plan, r);
  assert.deepEqual([r.final.proposal.expiry, r.final.proposal.premium_floor, r.final.proposal.premium_start], [1_797_062_400, "98765", "98765"]);
  const again = desk();
  Keeper.prototype.applyBoardQuote.call({}, plan, again);
  assert.equal(again.final.proposal.premium_floor, "68824", "a reservation is used once");
});

test("board quote: a plan created after the quote expired gets the desk proposal, not the stale signed price", () => {
  addReservation({ taker: "L", type: "call", strike: 66, size: 0.1, expiry: 1_797_062_400, premiumUsd: 0.2, premiumMicro: 200_000, validUntil: Date.now() - 120_000, takenAt: Date.now() - 180_000 });
  const r = desk();
  Keeper.prototype.applyBoardQuote.call({}, { ...plan, owner: "L" }, r);
  assert.equal(r.final.proposal.premium_floor, "68824");
});

test("board quote: the keeper uses premiumMicro exactly, even where premiumUsd x 1e6 would lose a micro", () => {
  assert.equal(Math.floor(0.000249 * 1e6), 248, "the float trap this guards against");
  addReservation({ taker: "M", type: "call", strike: 66, size: 0.1, expiry: 1_797_062_400, premiumUsd: 0.000249, premiumMicro: 249, validUntil: Date.now() + 60_000, takenAt: Date.now() });
  const r = desk();
  Keeper.prototype.applyBoardQuote.call({}, { ...plan, owner: "M" }, r);
  assert.deepEqual([r.final.proposal.premium_floor, r.final.proposal.premium_start], ["249", "249"]);
});

test("hasReservation: matches taker, type, strike and size while live; gone once used", () => {
  const T = Date.now();
  addReservation({ taker: "H", type: "call", strike: 66, size: 0.1, expiry: 1_797_062_400, premiumUsd: 0.1, premiumMicro: 100_000, validUntil: T + 60_000, takenAt: T });
  assert.equal(hasReservation("H", "call", 66, 0.1, T), true);
  assert.equal(hasReservation("H", "call", 66, 0.11, T), false);
  assert.equal(hasReservation("H", "put", 66, 0.1, T), false);
  assert.equal(hasReservation("X", "call", 66, 0.1, T), false);
  assert.equal(hasReservation("H", "call", 66, 0.1, T + 16 * 60_000), false, "past the 15 min reservation TTL");
  Keeper.prototype.applyBoardQuote.call({}, { ...plan, owner: "H" }, desk());
  assert.equal(hasReservation("H", "call", 66, 0.1, T), false);
});
