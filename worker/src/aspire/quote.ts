// Pool quote: what the Aspire pool would pay to buy (take) an option now, and the delta it would add.
// Mirrors the on-chain pool_take_round checks (programs/bide/src/instructions/round.rs) so `accepted` matches what the
// program would allow. Pure: pricing and state are injected.
import type { PoolState } from "../chain/types.js";
import type { PriceResult, PriceFailure } from "../pricer/consensus.js";
import { YEAR_SECS } from "../pricer/bs.js";
import { blackDelta } from "../risk/greeks.js";

export interface QuoteRequest { side: "put" | "call"; strike: number; size: number; expiry: number }

export interface QuoteDeps {
  spot: number;
  nowSecs: number;
  pool: PoolState | null;
  price: (type: "put" | "call", strike: number, expiryMs: number, size: number, quick: boolean) => PriceResult | PriceFailure;
}

export interface QuoteResponse extends QuoteRequest {
  spot: number;
  iv: number | null;
  tYears: number;
  fairPremiumUsd: number | null;
  premiumUsd: number | null;
  capUsd: number | null;
  capped: boolean;
  deltaPerUnit: number | null;
  poolDeltaChangeSol: number | null;
  hedgeChangeSol: number | null;
  accepted: boolean;
  reasons: string[];
  quotedAt: number;
}

export function parseQuoteRequest(q: Record<string, string | undefined>): QuoteRequest | string {
  const side = q.side;
  if (side !== "put" && side !== "call") return "side must be put or call";
  const strike = Number(q.strike), size = Number(q.size), expiry = Number(q.expiry);
  if (!(strike > 0)) return "strike must be a positive USD price";
  if (!(size > 0) || size > 1000) return "size must be in (0, 1000] SOL";
  if (!Number.isInteger(expiry) || expiry <= 0) return "expiry must be unix seconds";
  return { side, strike, size, expiry };
}

export function quotePool(req: QuoteRequest, d: QuoteDeps): QuoteResponse {
  const reasons: string[] = [];
  const tYears = Math.max(0, (req.expiry - d.nowSecs) / YEAR_SECS);
  const base: QuoteResponse = {
    ...req, spot: d.spot, iv: null, tYears, fairPremiumUsd: null, premiumUsd: null, capUsd: null, capped: false,
    deltaPerUnit: null, poolDeltaChangeSol: null, hedgeChangeSol: null, accepted: false, reasons, quotedAt: d.nowSecs * 1000,
  };
  if (!(d.spot > 0)) return { ...base, reasons: ["no spot price"] };
  if (tYears <= 0) return { ...base, reasons: ["expiry is in the past"] };

  const r = d.price(req.side, req.strike, req.expiry * 1000, req.size, req.expiry - d.nowSecs < 3600);
  if (!r.ok) return { ...base, reasons: [`pricer: ${r.reason}`] };

  const notionalUsd = req.strike * req.size;
  const bidUsd = r.bidPremium / 1e6;
  const deltaPerUnit = blackDelta(req.side, d.spot, req.strike, tYears, r.fairIv);
  // The put escrow moves WSOL the pool already holds (free vault → escrow), so it adds no delta: the change is the long
  // option alone. Calls escrow USDC. Either way: size × Δ.
  const poolDeltaChangeSol = req.size * deltaPerUnit;
  let premiumUsd = bidUsd, capUsd: number | null = null, capped = false;

  const p = d.pool;
  if (!p) reasons.push("pool account not found");
  else {
    capUsd = (notionalUsd * p.maxPremiumBpsOfNotional) / 10_000;
    if (premiumUsd > capUsd) { premiumUsd = capUsd; capped = true; }
    if (p.paused) reasons.push("pool is paused");
    const usdcFree = Number(p.usdcVault) / 1e6, wsolFree = Number(p.wsolVault) / 1e9;
    if (req.side === "put" && wsolFree < req.size) reasons.push(`pool has ${wsolFree.toFixed(4)} free WSOL; a put needs ${req.size} to escrow`);
    const usdcNeed = premiumUsd + (req.side === "call" ? notionalUsd : 0);
    if (usdcFree < usdcNeed) reasons.push(`pool has ${usdcFree.toFixed(2)} free USDC; needs ${usdcNeed.toFixed(2)}`);
    const openAfter = Number(p.openNotional) / 1e6 + notionalUsd;
    const maxOpen = Number(p.maxOpenNotional) / 1e6;
    if (openAfter > maxOpen) reasons.push(`open notional would be ${openAfter.toFixed(2)} > cap ${maxOpen.toFixed(2)} USDC`);
    if (p.lendShares === 0n) {
      // NAV without Lend shares: vaults + reserved legs at spot (the program also adds Lend value).
      const nav = usdcFree + wsolFree * d.spot + Number(p.reservedUsdc) / 1e6 + (Number(p.reservedWsol) / 1e9) * d.spot;
      if (openAfter * 10_000 > nav * p.maxUtilizationBps) reasons.push(`utilisation would exceed ${p.maxUtilizationBps / 100}% of pool NAV (${nav.toFixed(2)} USDC)`);
    }
    const windowOpen = d.nowSecs < p.spendWindowStart + p.spendWindowSecs;
    const spent = windowOpen ? Number(p.spendWindowSpent) / 1e6 : 0;
    const cap = Number(p.spendWindowCap) / 1e6;
    if (spent + premiumUsd > cap) reasons.push(`premium spend would be ${(spent + premiumUsd).toFixed(4)} > ${cap.toFixed(2)} USDC per ${Math.round(p.spendWindowSecs / 3600)} h`);
  }

  return {
    ...base, iv: r.fairIv, fairPremiumUsd: r.fairPremium / 1e6, premiumUsd, capUsd, capped, deltaPerUnit, poolDeltaChangeSol,
    hedgeChangeSol: -poolDeltaChangeSol, accepted: reasons.length === 0, reasons,
  };
}
