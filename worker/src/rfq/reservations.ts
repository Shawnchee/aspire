// Board quotes a wallet has reserved (POST /v1/board/take). The keeper reads these so the round it opens for that wallet's
// plan uses the SIGNED expiry and premium instead of the desk's own pick. In-process only, like the quote store.
export interface Reservation {
  taker: string;
  type: "put" | "call";
  strike: number; // USD
  size: number; // SOL
  expiry: number; // unix secs
  premiumUsd: number; // gross premium the pool pays (display)
  premiumMicro: number; // the same, exact whole micro-USD: what the keeper uses
  validUntil: number; // ms: the quote's firm deadline; the plan must be created by then
  takenAt: number; // ms
  /** Called by the keeper when it uses this reservation (keeps the liquidity fill counted). */
  onUse?: () => boolean;
  /** Called when a newer take from the same wallet replaces this one (frees its liquidity fill). */
  onReplace?: () => void;
  /** The liquidity fill this reservation holds (to credit a retake only while that fill is still live). */
  fillId?: number;
}

// The plan must be CREATED before the quote's validUntil (+ a small slot-clock grace), else the signed price would be a free option
// on later spot moves. TTL only bounds how long the keeper may take to open the round after that.
export const CREATE_GRACE_MS = 30_000;
const TTL_MS = 15 * 60_000;
const items: Reservation[] = [];

export function addReservation(r: Reservation): void {
  const now = Date.now();
  for (let i = items.length - 1; i >= 0; i--) if (now - items[i]!.takenAt > TTL_MS) items.splice(i, 1);
  if (items.length >= 1_000) items.shift();
  items.push(r);
}

/** Find and remove the reservation that matches a plan (owner, option type, strike, size). */
export function takeReservation(owner: string, type: "put" | "call", strikeMicro: bigint, sizeBase: bigint, planCreatedAtMs: number | undefined, now = Date.now()): Reservation | null {
  if (planCreatedAtMs === undefined) return null;
  const i = items.findIndex((r) => r.taker === owner && r.type === type && now - r.takenAt <= TTL_MS
    && planCreatedAtMs >= r.takenAt - CREATE_GRACE_MS && planCreatedAtMs <= r.validUntil + CREATE_GRACE_MS
    && BigInt(Math.round(r.strike * 1e6)) === strikeMicro && BigInt(Math.round(r.size * 1e9)) === sizeBase);
  return i < 0 ? null : items.splice(i, 1)[0]!;
}

/** True when this wallet already holds a live reservation for the same option and size (the keeper matches plans on these four fields). */
export function hasReservation(taker: string, type: "put" | "call", strike: number, size: number, now = Date.now(), expiry?: number): boolean {
  return findReservation(taker, type, strike, size, now, expiry) !== undefined;
}

export function findReservation(taker: string, type: "put" | "call", strike: number, size: number, now = Date.now(), expiry?: number): Reservation | undefined {
  return items.find((r) => r.taker === taker && r.type === type && r.strike === strike && r.size === size && now - r.takenAt <= TTL_MS && (expiry === undefined || r.expiry === expiry));
}

/** A wallet retaking the same option and size (e.g. its first transaction failed): drop the older reservation and free its
 * liquidity, so the retry isn't refused. The keeper then matches the plan to the newest signed price. */
export function replaceReservation(taker: string, type: "put" | "call", strike: number, size: number, expiry: number, now = Date.now()): boolean {
  let n = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const r = items[i]!;
    if (r.taker === taker && r.type === type && r.strike === strike && r.size === size && r.expiry === expiry && now - r.takenAt <= TTL_MS) { items.splice(i, 1); r.onReplace?.(); n++; }
  }
  return n > 0;
}

/** Test helper: forget every reservation. */
export function clearReservations(): void { items.length = 0; }
