// RFQ page model: structures, strike layout and payoff maths (mirrors worker/src/rfq/rfq.ts for previews and the chart).

export type Structure = "vanilla" | "vertical" | "butterfly" | "condor" | "iron_condor";
export type OptKind = "put" | "call";
export type Direction = "buy" | "sell";

export interface RfqLeg { kind: OptKind; strike: number; qty: number; side?: "long" | "short"; iv?: number; fairIv?: number; premiumUsd?: number; deltaPerUnit?: number }

export interface RfqQuote {
  id: string;
  status: "live" | "expired" | "accepted";
  quotedAt: number;
  expiresAt: number;
  acceptedAt: number | null;
  request: { structure: Structure; type?: OptKind; strikes: number[]; expiry: number; size: number; direction: Direction };
  legs: Required<RfqLeg>[];
  spot: number;
  tYears: number;
  netPremiumUsd: number;
  fairNetPremiumUsd: number;
  maxGainUsd: number | null;
  maxLossUsd: number | null;
  breakevens: number[];
  requesterDeltaSol: number;
  aspireDeltaChangeSol: number;
  hedge: { perpSol: number; lots: number; notionalUsd: number; feeUsd: number; capped: boolean; mark: number };
  execution: { onchain: boolean; network: "devnet" | null; reason: string; pool?: { accepted: boolean; premiumUsd: number | null; reasons: string[] } };
}

export interface RfqAccept { quote: RfqQuote; next: { network: "devnet"; plan: { side: "buy" | "sell"; strike: number; size: number; expiry: number }; note: string } }

/** Plain-English names first; the options term stays as a small tag. Blurbs are for a buyer; selling flips them. */
export const STRUCTURES: { id: Structure; label: string; term: string; blurb: string; sellBlurb: string }[] = [
  { id: "vanilla", label: "Up or down", term: "single option", blurb: "Pays if SOL moves your way", sellBlurb: "Get paid now; you owe if SOL moves past the price" },
  { id: "vertical", label: "Capped bet", term: "spread", blurb: "Cheaper up/down bet, gain capped", sellBlurb: "Get paid now; capped loss if SOL moves past it" },
  { id: "butterfly", label: "Pin a price", term: "butterfly", blurb: "Pays most if SOL ends near one price", sellBlurb: "Pays if SOL ends away from one price" },
  { id: "condor", label: "Stay in a range", term: "condor", blurb: "Pays if SOL ends inside a range", sellBlurb: "Pays if SOL breaks out of a range" },
  { id: "iron_condor", label: "Earn if calm", term: "iron condor", blurb: "Get paid now; keep it if SOL stays in range", sellBlurb: "Pay now; profit if SOL breaks out" },
];

/** Strikes for a structure around a centre strike, ascending (same order the worker expects). */
export function strikesFor(s: Structure, type: OptKind, centre: number, width: number): number[] {
  const r = (x: number) => Math.round(x * 100) / 100;
  switch (s) {
    case "vanilla": return [r(centre)];
    case "vertical": return type === "call" ? [r(centre), r(centre + width)] : [r(centre - width), r(centre)];
    case "butterfly": return [r(centre - width), r(centre), r(centre + width)];
    case "condor":
    case "iron_condor": return [r(centre - 2 * width), r(centre - width), r(centre + width), r(centre + 2 * width)];
  }
}

/** Leg template for the preview (direction buy; sell flips). */
export function legsFor(s: Structure, type: OptKind, k: number[], dir: Direction): RfqLeg[] {
  const legs: RfqLeg[] =
    s === "vanilla" ? [{ kind: type, strike: k[0], qty: 1 }]
    : s === "vertical" ? (type === "call" ? [{ kind: type, strike: k[0], qty: 1 }, { kind: type, strike: k[1], qty: -1 }] : [{ kind: type, strike: k[0], qty: -1 }, { kind: type, strike: k[1], qty: 1 }])
    : s === "butterfly" ? [{ kind: type, strike: k[0], qty: 1 }, { kind: type, strike: k[1], qty: -2 }, { kind: type, strike: k[2], qty: 1 }]
    : s === "condor" ? [{ kind: type, strike: k[0], qty: 1 }, { kind: type, strike: k[1], qty: -1 }, { kind: type, strike: k[2], qty: -1 }, { kind: type, strike: k[3], qty: 1 }]
    : [{ kind: "put", strike: k[0], qty: 1 }, { kind: "put", strike: k[1], qty: -1 }, { kind: "call", strike: k[2], qty: -1 }, { kind: "call", strike: k[3], qty: 1 }];
  return dir === "sell" ? legs.map((l) => ({ ...l, qty: -l.qty })) : legs;
}

const intrinsic = (l: RfqLeg, s: number) => (l.kind === "call" ? Math.max(0, s - l.strike) : Math.max(0, l.strike - s));

/** Requester P&L at expiry (USD), net of premium. */
export function pnlAt(legs: RfqLeg[], size: number, netPremiumUsd: number, s: number): number {
  return legs.reduce((a, l) => a + l.qty * intrinsic(l, s), 0) * size - netPremiumUsd;
}

/** Expiry choices the venues list: the next three daily 08:00 UTC expiries plus the next two Friday weeklies. */
export function expiryChoices(nowMs: number): { expiry: number; label: string }[] {
  const out = new Map<number, string>();
  const d0 = new Date(nowMs);
  const at8 = (y: number, m: number, d: number) => Date.UTC(y, m, d, 8) / 1000;
  let t = at8(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate());
  if (t * 1000 <= nowMs + 3600_000) t += 86_400;
  for (let i = 0; i < 3; i++) out.set(t + i * 86_400, "");
  let f = t;
  while (new Date(f * 1000).getUTCDay() !== 5) f += 86_400;
  out.set(f, "");
  out.set(f + 7 * 86_400, "");
  return [...out.keys()].sort((a, b) => a - b).map((e) => {
    const d = new Date(e * 1000);
    const days = Math.max(0, (e * 1000 - nowMs) / 86_400_000);
    return { expiry: e, label: `${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })} · ${days < 1 ? `${Math.round(days * 24)}h` : `${days.toFixed(days < 10 ? 1 : 0)}d`}` };
  });
}

export function sentence(s: Structure, type: OptKind, dir: Direction, k: number[], size: number, expiryLabel: string): string {
  const name = STRUCTURES.find((x) => x.id === s)!.term;
  const what = s === "iron_condor" ? "iron condor" : s === "vanilla" ? type : `${type} ${name}`;
  return `${dir === "buy" ? "Buy" : "Sell"} ${size} SOL ${what} ${k.map((x) => `$${x}`).join(" / ")}, expiring ${expiryLabel.split(" · ")[0]} 08:00 UTC.`;
}
