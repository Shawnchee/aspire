// Read-only Phoenix perps client (mainnet), wrapping @ellipsis-labs/rise. No signing, no orders: those come later
// behind dry-run and hard caps. Every method returns plain numbers so the keeper and tests don't touch SDK types.
import { createPhoenixClient } from "@ellipsis-labs/rise";

export const PHOENIX_API_URL = "https://perp-api.phoenix.trade";

export interface PhoenixMarketInfo {
  symbol: string;
  status: string;
  marketPubkey: string;
  /** Base lot size in units of the asset (SOL: 0.01). The smallest order step. */
  baseLotUnits: number;
  takerFee: number;
  makerFee: number;
  fundingIntervalSeconds: number;
}

export interface PhoenixMarkPrice {
  symbol: string;
  mark: number;
  oracle: number;
  /** Current funding rate per interval, as a fraction (0.0001 = 1 bp). Positive: longs pay shorts. */
  fundingRatePerInterval: number;
  /** Annualised funding, as a fraction. */
  fundingRateAnnual: number;
  /** ms since epoch, from Phoenix. */
  timestampMs: number;
}

export interface PhoenixPosition {
  symbol: string;
  /** Signed position in asset units (negative = short). */
  sizeUnits: number;
  entryPriceUsd?: number;
}

export interface PhoenixAccount {
  authority: string;
  /** Phoenix trader state ("uninitialized" before register). */
  state: string;
  canPlaceMarketOrder: boolean;
  canDeposit: boolean;
  /** USD collateral of subaccount 0, as Phoenix reports it. */
  collateralUsd: number;
  positions: PhoenixPosition[];
  slot: number;
}

export interface PhoenixAccess {
  exchangeActive: boolean;
  gated: boolean;
  whitelisted: boolean;
  whitelistedAt: string | null;
}

/** The surface the keeper depends on. Tests use a fake. */
export interface PhoenixReader {
  market(symbol: string): Promise<PhoenixMarketInfo>;
  markPrice(symbol: string): Promise<PhoenixMarkPrice>;
  account(authority: string): Promise<PhoenixAccount>;
  access(authority: string): Promise<PhoenixAccess>;
}

const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" || typeof v === "bigint" ? Number(v) : NaN);

/** Signed size in asset units from a trader-state position row. Exported for tests. */
export function positionUnits(row: { basePositionLots: string; basePositionUnits?: string }, baseLotUnits: number): number {
  if (row.basePositionUnits !== undefined && row.basePositionUnits !== "") return num(row.basePositionUnits);
  return num(row.basePositionLots) * baseLotUnits;
}

export function createPhoenixReader(opts: { apiUrl?: string } = {}): PhoenixReader {
  // ws: false and stream: false keep it a plain HTTP client (no sockets held open by the worker).
  const c: any = createPhoenixClient({ apiUrl: opts.apiUrl ?? PHOENIX_API_URL, ws: false, exchangeMetadata: { stream: false } } as any);
  const markets = new Map<string, PhoenixMarketInfo>();

  async function market(symbol: string): Promise<PhoenixMarketInfo> {
    const hit = markets.get(symbol);
    if (hit) return hit;
    const m = await c.api.markets().getMarket(symbol);
    const lotsDecimals = num(m.baseLotsDecimals ?? m.units?.baseLotsDecimals);
    const info: PhoenixMarketInfo = {
      symbol: m.symbol,
      status: m.marketStatus,
      marketPubkey: m.marketPubkey,
      baseLotUnits: Number.isFinite(lotsDecimals) ? 10 ** -lotsDecimals : NaN,
      takerFee: num(m.takerFee ?? m.fees?.takerFee),
      makerFee: num(m.makerFee ?? m.fees?.makerFee),
      fundingIntervalSeconds: num(m.fundingIntervalSeconds),
    };
    if (!(info.baseLotUnits > 0)) throw new Error(`phoenix market ${symbol}: no lot size in response`);
    markets.set(symbol, info);
    return info;
  }

  return {
    market,
    async markPrice(symbol) {
      const s = await c.api.markets().getLatestMarketStats(symbol);
      // Phoenix reports funding rates in percent (annualised 8.37 = 8.37 %); convert to fractions.
      return {
        symbol: s.symbol,
        mark: num(s.mark_price),
        oracle: num(s.oracle_price),
        fundingRatePerInterval: num(s.current_funding_rate) / 100,
        fundingRateAnnual: num(s.annualized_funding_rate) / 100,
        timestampMs: num(s.timestamp_ms),
      };
    },
    async account(authority) {
      const r = await c.api.traders().getTraderStateSnapshot(authority, { traderPdaIndex: 0 });
      const snap = r.snapshot ?? r;
      const caps = snap.capabilities?.capabilities ?? {};
      const sub = (snap.subaccounts ?? []).find((s: any) => s.subaccountIndex === 0);
      const positions: PhoenixPosition[] = [];
      for (const p of sub?.positions ?? []) {
        const info = await market(p.symbol);
        positions.push({ symbol: p.symbol, sizeUnits: positionUnits(p, info.baseLotUnits), entryPriceUsd: p.entryPriceUsd ? num(p.entryPriceUsd) : undefined });
      }
      return {
        authority,
        state: snap.capabilities?.state ?? "unknown",
        canPlaceMarketOrder: !!(caps.placeMarketOrder?.immediate || caps.placeMarketOrder?.viaColdActivation),
        canDeposit: !!(caps.depositCollateral?.immediate || caps.depositCollateral?.viaColdActivation),
        collateralUsd: sub ? num(sub.collateral) : 0,
        positions,
        slot: num(r.slot),
      };
    },
    async access(authority) {
      const [st, inv] = await Promise.all([c.api.exchange().getStatus(), c.api.invite().checkWallet(authority)]);
      return { exchangeActive: !!st.active, gated: !!st.gated, whitelisted: !!inv.whitelisted, whitelistedAt: inv.whitelisted_at ?? null };
    },
  };
}
