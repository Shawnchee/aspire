// Board quotes a wallet has reserved (POST /v1/board/take). The keeper reads these so the round it opens for that wallet's
// plan uses the SIGNED expiry and premium instead of the desk's own pick. In-process only, like the quote store.
export interface Reservation {
  taker: string;
  type: "put" | "call";
  strike: number; // USD
  size: number; // SOL
  expiry: number; // unix secs
  premiumUsd: number; // gross premium the pool pays
  takenAt: number; // ms
}

const TTL_MS = 30 * 60_000; // the plan must be created and opened within 30 min of reserving
const items: Reservation[] = [];

export function addReservation(r: Reservation): void {
  const now = Date.now();
  for (let i = items.length - 1; i >= 0; i--) if (now - items[i]!.takenAt > TTL_MS) items.splice(i, 1);
  if (items.length >= 1_000) items.shift();
  items.push(r);
}

/** Find and remove the reservation that matches a plan (owner, option type, strike, size). */
export function takeReservation(owner: string, type: "put" | "call", strikeMicro: bigint, sizeBase: bigint, now = Date.now()): Reservation | null {
  const i = items.findIndex((r) => r.taker === owner && r.type === type && now - r.takenAt <= TTL_MS
    && BigInt(Math.round(r.strike * 1e6)) === strikeMicro && BigInt(Math.round(r.size * 1e9)) === sizeBase);
  return i < 0 ? null : items.splice(i, 1)[0]!;
}
