-- 210: do not call it value when the exchanges say it is not, and a one-week
-- Pinnacle comparison.
--
-- STATUS: WRITTEN, NOT APPLIED (26 Dec 2026). Needs the owner's approval.
--
-- WHY (owner, 26 Dec 2026: "Hold rule and Pinnacle trial"). Our Pinnacle price
-- is often late, and a UK price measured against a late Pinnacle looks like
-- value when the market has only moved first. MK Dons 1.83 and Tranmere 2.20
-- were both PRIME that day and both worse than the exchanges at the time.
--
-- PART 1, THE HOLD. lib/exchangeHold.js applies it to match result where the
-- engine prices the board. This is the same rule in SQL, for the writers that
-- never pass through there: publish_new_market_signals() (goals, double chance,
-- draw no bet), and as a second lock on match result.
--   * a BEFORE INSERT trigger refuses a new PRIME or EDGE the exchanges reject
--   * v_signal_price_check cannot lift a WATCH or lower to PRIME or EDGE then
--   * send_prime_alerts() does not send one
-- A row already recorded is never touched: not its rung, price or result.
--
-- PART 2, THE TRIAL. `pinnacle_trial` holds The Odds API's Pinnacle price for a
-- week (ingestOddsApi.js, ends 3 Jan 2027 by itself). Nothing live reads it.
--
-- NO CRON JOB, POLICY OR PUBLISHED TABLE CHANGES. The two edits to deployed
-- objects refuse to run if either has changed underneath them.
--
-- TO REVERT: drop trigger trg_ac_exchange_hold on public.value_signals; swap the
-- two edited strings below back; then drop pick_holds, pinnacle_trial and the
-- three functions.

begin;

create table public.pick_holds (
  match_id       uuid        not null references public.matches(id) on delete cascade,
  market         text        not null,
  market_line    numeric,
  outcome        text        not null,
  rung           text        not null,
  price          numeric     not null,
  bookmaker      text,
  pinnacle_edge  numeric     not null,
  exchange_prob  numeric     not null,
  first_held_at  timestamptz not null default now(),
  last_held_at   timestamptz not null default now()
);
comment on table public.pick_holds is
  'Bets that would have been PRIME or EDGE but were below the exchanges'' fair price. Kept so the rule can be judged (210).';
create unique index pick_holds_key on public.pick_holds (match_id, market, market_line, outcome) nulls not distinct;

create table public.pinnacle_trial (
  id              bigint generated always as identity primary key,
  match_id        uuid        not null references public.matches(id) on delete cascade,
  market          text        not null,
  market_line     numeric,
  home_odds       numeric     not null,
  draw_odds       numeric,
  away_odds       numeric     not null,
  feed_updated_at timestamptz,
  seen_at         timestamptz not null default now()
);
create index pinnacle_trial_match_idx on public.pinnacle_trial (match_id, market, seen_at);

alter table public.pick_holds enable row level security;
alter table public.pinnacle_trial enable row level security;
revoke all on public.pick_holds, public.pinnacle_trial from anon, authenticated;
grant all on public.pick_holds, public.pinnacle_trial to service_role;

-- The exchanges' fair probability of one selection, or null when fewer than two
-- of them have been seen since Pinnacle last moved. Same rule, same limits as
-- lib/exchangeHold.js: six hours, margin above 0 and at most 8%, middle value.
create function public.exchange_fair_prob(p_match uuid, p_market text, p_line numeric, p_outcome text)
returns numeric language sql stable security invoker set search_path to 'public', 'pg_catalog' as $fn$
  with src as (
    select case when coalesce(p_market, 'h2h') in ('h2h', 'dc', 'dnb') then 'h2h' else p_market end as mkt,
           case when p_market = 'totals' then p_line end as line
     where coalesce(p_market, 'h2h') in ('h2h', 'dc', 'dnb', 'totals')
  ), pin as (
    select o.fetched_at as moved
      from public.odds o, src
     where o.match_id = p_match and o.bookmaker = 'pinnacle' and o.market = src.mkt
       and o.market_line is not distinct from src.line
     order by o.fetched_at desc limit 1
  ), q as (
    select ex.book, o.home_odds as h, o.draw_odds as d, o.away_odds as a,
           -- When it was last SEEN, if the price is still the one it moved to.
           greatest(o.fetched_at, (select ol.confirmed_at from public.odds_latest ol
              where ol.match_id = p_match and ol.bookmaker = ex.book and ol.market = src.mkt
                and ol.market_line is not distinct from src.line
                and ol.home_odds = o.home_odds and ol.away_odds = o.away_odds
                and ol.draw_odds is not distinct from o.draw_odds)) as seen
      from src
      cross join unnest(array['betfair_ex_uk', 'smarkets', 'matchbook']) as ex(book)
      cross join lateral (
        select o.home_odds, o.draw_odds, o.away_odds, o.fetched_at from public.odds o
         where o.match_id = p_match and o.bookmaker = ex.book and o.market = src.mkt
           and o.market_line is not distinct from src.line
         order by o.fetched_at desc limit 1) o
  ), v as (
    select public.shin_devig(case when src.mkt = 'h2h' then array[q.h, q.d, q.a] else array[q.h, q.a] end::float8[]) as f
      from q, src, pin
     where q.h > 1 and q.a > 1 and (src.mkt <> 'h2h' or q.d > 1)
       and q.seen > pin.moved and q.seen >= now() - interval '6 hours'
       and 1 / q.h + 1 / q.a + case when src.mkt = 'h2h' then 1 / q.d else 0 end > 1
       and 1 / q.h + 1 / q.a + case when src.mkt = 'h2h' then 1 / q.d else 0 end <= 1.08
  ), m as (
    select count(*) as n,
           percentile_cont(0.5) within group (order by f[1]) as p1,
           percentile_cont(0.5) within group (order by f[2]) as p2,
           percentile_cont(0.5) within group (order by f[3]) as p3
      from v where f is not null
  )
  select case when n < 2 then null else (case p_outcome
      when 'home' then p1 when 'draw' then p2 when 'away' then p3
      when 'over' then p1 when 'under' then p2
      when 'dc_1x' then p1 + p2 when 'dc_12' then p1 + p3 when 'dc_x2' then p2 + p3
      when 'dnb_home' then p1 / nullif(p1 + p3, 0) when 'dnb_away' then p3 / nullif(p1 + p3, 0)
    end)::numeric end
  from m
$fn$;

create function public.exchange_says_no(p_match uuid, p_market text, p_line numeric, p_outcome text, p_price numeric)
returns boolean language sql stable security invoker set search_path to 'public', 'pg_catalog' as $fn$
  select coalesce(public.exchange_fair_prob(p_match, p_market, p_line, p_outcome) * p_price < 1, false)
$fn$;

-- Runs before trg_dedupe_value_signals (triggers fire in name order), so a held
-- bet cannot merge into, or bump, a row that is already there.
create function public.hold_when_exchanges_disagree() returns trigger
language plpgsql set search_path to 'public', 'pg_temp' as $fn$
declare v_rung text; v_prob numeric;
begin
  if coalesce(new.phase, 'prematch') <> 'prematch' or coalesce(new.result, 'pending') <> 'pending'
     or coalesce(new.market, 'h2h') not in ('h2h', 'totals', 'dc', 'dnb') then
    return new;
  end if;
  v_rung := public.signal_rung(new.detected_odds, new.detected_edge, new.mxs, new.market);
  if v_rung is null or v_rung not in ('PRIME', 'EDGE') then return new; end if;
  v_prob := public.exchange_fair_prob(new.match_id, new.market, new.market_line, new.outcome);
  if v_prob is null or v_prob * new.detected_odds >= 1 then return new; end if;

  insert into public.pick_holds (match_id, market, market_line, outcome, rung, price, bookmaker, pinnacle_edge, exchange_prob)
  values (new.match_id, coalesce(new.market, 'h2h'), new.market_line, new.outcome, v_rung,
          new.detected_odds, new.bookmaker, new.detected_edge, round(v_prob, 4))
  on conflict (match_id, market, market_line, outcome) do update
    set rung = excluded.rung, price = excluded.price, bookmaker = excluded.bookmaker,
        pinnacle_edge = excluded.pinnacle_edge, exchange_prob = excluded.exchange_prob, last_held_at = now();
  return null;
end $fn$;

create trigger trg_ac_exchange_hold before insert on public.value_signals
  for each row execute function public.hold_when_exchanges_disagree();

revoke all on function public.hold_when_exchanges_disagree() from public, anon, authenticated;
revoke all on function public.exchange_fair_prob(uuid, text, numeric, text) from public, anon, authenticated;
revoke all on function public.exchange_says_no(uuid, text, numeric, text, numeric) from public, anon, authenticated;
grant execute on function public.hold_when_exchanges_disagree() to service_role;
grant execute on function public.exchange_fair_prob(uuid, text, numeric, text) to service_role;
grant execute on function public.exchange_says_no(uuid, text, numeric, text, numeric) to service_role;

do $mig$
declare
  d text; n text;
  a1 text := 'ELSE live_signal_rung(rung, best, edge, mxs, market)';
  b1 text := 'WHEN rung IS DISTINCT FROM ''PRIME''::text AND rung IS DISTINCT FROM ''EDGE''::text AND (live_signal_rung(rung, best, edge, mxs, market) = ANY (ARRAY[''PRIME''::text, ''EDGE''::text])) AND exchange_says_no(match_id, market, market_line, outcome, best) THEN ''WATCH''::text ELSE live_signal_rung(rung, best, edge, mxs, market)';
  a2 text := 'where s.rung = ''PRIME'' and s.odds >= s.floor_odds';
  b2 text := 'where s.rung = ''PRIME'' and s.odds >= s.floor_odds
      and not public.exchange_says_no(s.match_id, s.market, s.market_line, s.outcome, s.odds)';
begin
  d := pg_get_viewdef('public.v_signal_price_check'::regclass);
  n := replace(d, a1, b1);
  if n = d then raise exception '210: v_signal_price_check is not the version this edits'; end if;
  execute 'create or replace view public.v_signal_price_check with (' ||
    coalesce((select array_to_string(reloptions, ',') from pg_class where oid = 'public.v_signal_price_check'::regclass), 'security_barrier=false')
    || ') as ' || n;

  d := pg_get_functiondef('public.send_prime_alerts()'::regprocedure);
  n := replace(d, a2, b2);
  if n = d then raise exception '210: send_prime_alerts is not the version this edits'; end if;
  execute n;
end $mig$;

commit;
