// Simulated Phoenix perp account. Fills at the live Phoenix mainnet mark plus the market's taker fee; funding accrues
// continuously at Phoenix's live per-interval rate. No transactions. Pure state machine: callers pass prices/time in.
//
// Conventions: position in SOL (negative = short), USD in dollars. Phoenix funding: positive rate → longs pay shorts.

export interface BrokerState {
  positionSol: number;
  /** Average entry price of the open position (0 when flat). */
  entryPrice: number;
  realizedPnlUsd: number;
  feesUsd: number; // ≤ 0
  fundingUsd: number; // + received, − paid
  lastFundingAt: number; // ms
}

export interface SimFill {
  side: "buy" | "sell";
  sizeSol: number;
  price: number;
  feeUsd: number;
  positionAfterSol: number;
  realizedUsd: number;
}

export const emptyBroker = (now: number): BrokerState => ({ positionSol: 0, entryPrice: 0, realizedPnlUsd: 0, feesUsd: 0, fundingUsd: 0, lastFundingAt: now });

const EPS = 1e-12;

/** Apply a signed trade of `deltaSol` at `price`. Returns the new state and the fill. */
export function applyFill(s: BrokerState, deltaSol: number, price: number, takerFee: number): { state: BrokerState; fill: SimFill } {
  const pos = s.positionSol;
  const next = pos + deltaSol;
  let realized = 0;
  let entry = s.entryPrice;
  if (Math.abs(pos) < EPS || Math.sign(pos) === Math.sign(deltaSol)) {
    // opening or adding: weighted average entry
    entry = Math.abs(next) < EPS ? 0 : (Math.abs(pos) * s.entryPrice + Math.abs(deltaSol) * price) / Math.abs(next);
  } else {
    // reducing, closing or flipping
    const closed = Math.min(Math.abs(deltaSol), Math.abs(pos));
    realized = closed * (price - s.entryPrice) * Math.sign(pos);
    if (Math.abs(next) < EPS) entry = 0;
    else if (Math.sign(next) !== Math.sign(pos)) entry = price; // flipped: remainder opened at this price
  }
  const fee = -Math.abs(deltaSol) * price * takerFee;
  const positionSol = Math.abs(next) < EPS ? 0 : next;
  const state: BrokerState = { ...s, positionSol, entryPrice: entry, realizedPnlUsd: s.realizedPnlUsd + realized, feesUsd: s.feesUsd + fee };
  return { state, fill: { side: deltaSol > 0 ? "buy" : "sell", sizeSol: Math.abs(deltaSol), price, feeUsd: Math.abs(fee), positionAfterSol: positionSol, realizedUsd: realized } };
}

/** Accrue funding from lastFundingAt to `now` at `ratePerInterval` (fraction) on the position's mark notional. */
export function accrueFunding(s: BrokerState, now: number, mark: number, ratePerInterval: number, intervalSecs: number): BrokerState {
  const dtSecs = Math.max(0, (now - s.lastFundingAt) / 1000);
  if (!(intervalSecs > 0) || dtSecs === 0) return { ...s, lastFundingAt: Math.max(s.lastFundingAt, now) };
  // longs pay when rate > 0: a long's funding is −pos·mark·rate; a short (pos < 0) receives.
  const f = -s.positionSol * mark * ratePerInterval * (dtSecs / intervalSecs);
  return { ...s, fundingUsd: s.fundingUsd + f, lastFundingAt: now };
}

export const unrealizedUsd = (s: BrokerState, mark: number) => (s.positionSol === 0 ? 0 : s.positionSol * (mark - s.entryPrice));
