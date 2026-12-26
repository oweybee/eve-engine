-- 209: the UK exchange price test. PAPER ONLY.
--
-- STATUS: WRITTEN, NOT APPLIED (26 Dec 2026). Needs the owner's approval.
--
-- WHAT IT IS (owner, 26 Dec 2026: "Build it"). Betfair Exchange, Smarkets and
-- Matchbook have been in `odds` since 9 Dec and are not allowed to set a price
-- (lib/marketAnchor EXCLUDED_BOOKS). This logs what PRIME and EDGE would have
-- been at their prices after commission, and measures it against the close.
-- Rules: lib/exchangePaper.js. Writer: paperTradeExchange.js, an engine step.
--
-- WHY NOT paper_trades. get_paper_model_public_cards() publishes every model
-- in that table to the site, and price_was_takeable() refuses an exchange, so
-- the test would have been public on day one and could never have passed.
--
-- NOTHING LIVE MOVES. Two new tables and one view. No existing table, function,
-- policy, grant or cron job is changed. Nothing here is readable by a browser.
--
-- Reversible:
--   drop view public.exchange_paper_verdict;
--   drop table public.exchange_paper_trades, public.exchange_limits;

begin;

-- Latest stake available per exchange selection. Overwritten on every poll.
create table public.exchange_limits (
  match_id        uuid        not null references public.matches(id) on delete cascade,
  bookmaker       text        not null,
  market          text        not null check (market in ('h2h', 'totals')),
  market_line     numeric,
  selection       text        not null,
  price           numeric     not null check (price > 1),
  stake_available numeric     not null check (stake_available >= 0),
  seen_at         timestamptz not null
);
create unique index exchange_limits_key
  on public.exchange_limits (match_id, bookmaker, market, market_line, selection) nulls not distinct;

create table public.exchange_paper_trades (
  id                uuid        primary key default gen_random_uuid(),
  test_version      text        not null,
  match_id          uuid        not null references public.matches(id) on delete cascade,
  kickoff_at        timestamptz not null,
  market            text        not null check (market in ('h2h', 'totals')),
  market_line       numeric,
  selection         text        not null check (selection in ('home', 'draw', 'away', 'over', 'under')),
  exchange          text        not null,
  price_gross       numeric     not null check (price_gross > 1),
  commission        numeric     not null check (commission >= 0 and commission < 1),
  price_net         numeric     not null check (price_net > 1),
  best_uk_price     numeric,
  fair_prob         numeric     not null check (fair_prob > 0 and fair_prob < 1),
  market_prob       numeric     not null,
  edge              numeric     not null,
  mxs               integer     not null,
  rung              text        not null check (rung in ('PRIME', 'EDGE')),
  books_quoting     integer     not null,
  quoted_at         timestamptz not null,
  anchor_changed_at timestamptz,
  logged_at         timestamptz not null default now(),
  stake_available   numeric,
  held_next_check   boolean,
  result            text        not null default 'pending' check (result in ('pending', 'win', 'loss', 'void')),
  pl_units          numeric,
  close_no_vig_odds numeric,
  no_vig_clv        numeric,
  settled_at        timestamptz
);
-- One entry per bet, the first sighting. The writer's ON CONFLICT target.
create unique index exchange_paper_trades_key
  on public.exchange_paper_trades (test_version, match_id, market, market_line, selection) nulls not distinct;
create index exchange_paper_trades_match_idx on public.exchange_paper_trades (match_id);

alter table public.exchange_limits enable row level security;
alter table public.exchange_paper_trades enable row level security;
revoke all on public.exchange_limits, public.exchange_paper_trades from anon, authenticated;
grant all on public.exchange_limits, public.exchange_paper_trades to service_role;

-- The answer, in one row per test version. The four conditions were fixed on
-- 26 Dec 2026, before the first entry. They are read over the first 150
-- fixtures that settled with GBP 50 or more available and a closing price, so
-- waiting longer cannot turn a fail into a pass.
create view public.exchange_paper_verdict with (security_invoker = on) as
with e as (
  select * from public.exchange_paper_trades where result <> 'void'
), fx as (
  select test_version, match_id, min(kickoff_at) as ko, avg(no_vig_clv) as clv, avg(pl_units) as pl
    from e
   where result in ('win', 'loss') and stake_available >= 50 and no_vig_clv is not null
   group by 1, 2
), cohort as (
  select * from (select fx.*, row_number() over (partition by test_version order by ko, match_id) as rn from fx) r
   where rn <= 150
), c as (
  select test_version, count(*)::int as fixtures, avg(clv) as clv,
         avg(clv) / nullif(stddev(clv) / sqrt(count(*)), 0) as z, avg(pl) as pl, max(ko) as last_ko
    from cohort group by 1
), a as (
  -- Every entry up to the end of the cohort, counted or not.
  select e.test_version, count(*)::int as entries,
         count(distinct e.match_id) filter (where e.result in ('win', 'loss'))::int as settled_fixtures,
         avg((coalesce(e.stake_available, 0) >= 50)::int) as stake_share,
         avg(e.held_next_check::int) as held_share,
         count(e.held_next_check)::int as held_measured
    from e left join c using (test_version)
   where coalesce(c.fixtures, 0) < 150 or e.kickoff_at <= c.last_ko
   group by 1
)
select a.test_version, a.entries, a.settled_fixtures,
       coalesce(c.fixtures, 0) as counted_fixtures,
       round(100 * c.clv, 2) as clv_pct, round(c.z::numeric, 2) as clv_z, round(100 * c.pl, 2) as return_pct,
       round(100 * a.stake_share, 1) as stake_ok_pct,
       round(100 * a.held_share, 1) as held_pct, a.held_measured,
       case
         when coalesce(c.fixtures, 0) < 150 and a.settled_fixtures >= 150 and a.stake_share < 0.5
           then 'FAIL: fewer than half of entries had 50 or more available'
         when coalesce(c.fixtures, 0) < 150
           then format('RUNNING: %s of 150 fixtures', coalesce(c.fixtures, 0))
         when c.clv < 0.005 then 'FAIL: does not beat the closing price by 0.5%'
         when c.z is null or c.z < 2 then 'FAIL: the result is not clear of chance'
         when a.stake_share < 0.5 then 'FAIL: fewer than half of entries had 50 or more available'
         when a.held_share is null or a.held_share < 0.5 then 'FAIL: fewer than half of prices were still there on the next check'
         else 'PASS: ready for the owner to rule on'
       end as verdict
  from a left join c using (test_version);

revoke all on public.exchange_paper_verdict from anon, authenticated;
grant select on public.exchange_paper_verdict to service_role;

do $$
begin
  if has_table_privilege('anon', 'public.exchange_paper_trades', 'select')
     or has_table_privilege('authenticated', 'public.exchange_paper_trades', 'select')
     or has_table_privilege('anon', 'public.exchange_limits', 'select')
     or has_table_privilege('authenticated', 'public.exchange_limits', 'select')
     or has_table_privilege('anon', 'public.exchange_paper_verdict', 'select')
     or has_table_privilege('authenticated', 'public.exchange_paper_verdict', 'select') then
    raise exception '209: the paper test must not be readable by a browser';
  end if;
end $$;

commit;
