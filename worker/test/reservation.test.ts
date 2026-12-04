import { test } from "node:test";
import assert from "node:assert/strict";
import { addReservation } from "../src/rfq/reservations.js";
import { Keeper } from "../src/keeper/index.js";

const plan: any = { pubkey: "P", owner: "W", side: "Sell", quick: false, targetStrike: 66_000_000n, exitStrike: 66_000_000n, sizeTotal: 100_000_000n, sizeFilled: 0n, createdAt: Math.floor(Date.now() / 1000) };
const desk = () => ({ final: { status: "open", proposal: { action: "open", strike: "66000000", size: "100000000", expiry: 1_796_544_000, auction_secs: 300, premium_start: "137648", premium_floor: "68824", rationale: "desk" } } }) as any;

test("board quote: the round uses the signed expiry and premium, once; other plans keep the desk proposal", () => {
  addReservation({ taker: "W", type: "call", strike: 66, size: 0.1, expiry: 1_797_062_400, premiumUsd: 0.098765, validUntil: Date.now() + 60_000, takenAt: Date.now() });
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
  addReservation({ taker: "L", type: "call", strike: 66, size: 0.1, expiry: 1_797_062_400, premiumUsd: 0.2, validUntil: Date.now() - 120_000, takenAt: Date.now() - 180_000 });
  const r = desk();
  Keeper.prototype.applyBoardQuote.call({}, { ...plan, owner: "L" }, r);
  assert.equal(r.final.proposal.premium_floor, "68824");
});
