-- Aspire hedge ledger (simulated fills at Phoenix mainnet prices). Mirrors worker/data/hedge-ledger.json.
-- Public read (anon), writes only with the service key (worker).

create table if not exists hedge_fills (
  id text primary key,
  ts timestamptz not null,
  symbol text not null default 'SOL',
  side text not null check (side in ('buy', 'sell')),
  size_sol double precision not null,
  price double precision not null,
  fee_usd double precision not null,
  position_after_sol double precision not null,
  target_sol double precision not null,
  pool_delta_sol double precision not null,
  reason text not null check (reason in ('rebalance', 'kill_switch', 'cap')),
  simulated boolean not null default true,
  venue text not null default 'phoenix-mainnet-prices'
);
create index if not exists hedge_fills_ts on hedge_fills (ts desc);

create table if not exists hedge_history (
  ts timestamptz primary key,
  spot double precision not null,
  pool_delta_sol double precision not null,
  hedge_sol double precision not null,
  net_delta_sol double precision not null,
  unhedged_pnl_usd double precision not null,
  hedged_pnl_usd double precision not null
);

alter table hedge_fills enable row level security;
alter table hedge_history enable row level security;
drop policy if exists hedge_fills_read on hedge_fills;
create policy hedge_fills_read on hedge_fills for select using (true);
drop policy if exists hedge_history_read on hedge_history;
create policy hedge_history_read on hedge_history for select using (true);
