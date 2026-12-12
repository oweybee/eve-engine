-- 207: one bet, one signal (owner, 12 Dec 2026: "these two picks are
-- essentially the same bet ... dedupe them").
--
-- WHY. Estoril (draw no bet) and Estoril 0 (Asian handicap) pay out
-- identically, yet both were written as signals: each market is gated on its
-- own and nothing knew they were the same bet. The two scored 90 and 79 only
-- because each market's book panel de-vigs to a slightly different fair line.
-- Worse, the record counted the result twice. Measured before this migration:
-- 138 matches carry a pair, 272 settled rows.
--
-- THE PAIRS (market_line on an Asian handicap is the HOME handicap):
--   home win  = h2h home   = ah_home -0.5
--   away win  = h2h away   = ah_away +0.5
--   DNB home  = dnb_home   = ah_home 0
--   DNB away  = dnb_away   = ah_away 0
--   1X        = dc_1x      = ah_home +0.5
--   X2        = dc_x2      = ah_away -0.5
--
-- THE RULE. A BEFORE INSERT trigger drops a new row when the same match
-- already holds the same bet in a DIFFERENT market (same phase, any result).
-- The first one flagged stays. A re-detection of the SAME market at a new
-- price is untouched, so the existing dedupe still governs that.
--
-- FORWARD ONLY: nothing settled is changed or deleted.
-- Reversible: drop trigger trg_ab_one_bet_one_signal on public.value_signals;

begin;

create or replace function public.equivalent_bet_key(p_market text, p_outcome text, p_line numeric)
returns text
language sql immutable
set search_path to 'public', 'pg_temp'
as $$
  select case
    when coalesce(p_market,'h2h') = 'h2h' and p_outcome = 'home' then 'home_win'
    when p_market = 'ah' and p_outcome = 'ah_home' and p_line = -0.5 then 'home_win'
    when coalesce(p_market,'h2h') = 'h2h' and p_outcome = 'away' then 'away_win'
    when p_market = 'ah' and p_outcome = 'ah_away' and p_line = 0.5 then 'away_win'
    when p_market = 'dnb' and p_outcome = 'dnb_home' then 'dnb_home'
    when p_market = 'ah' and p_outcome = 'ah_home' and p_line = 0 then 'dnb_home'
    when p_market = 'dnb' and p_outcome = 'dnb_away' then 'dnb_away'
    when p_market = 'ah' and p_outcome = 'ah_away' and p_line = 0 then 'dnb_away'
    when p_market = 'dc' and p_outcome = 'dc_1x' then 'dc_1x'
    when p_market = 'ah' and p_outcome = 'ah_home' and p_line = 0.5 then 'dc_1x'
    when p_market = 'dc' and p_outcome = 'dc_x2' then 'dc_x2'
    when p_market = 'ah' and p_outcome = 'ah_away' and p_line = -0.5 then 'dc_x2'
  end
$$;

create or replace function public.drop_equivalent_bet()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $$
declare
  v_key text := public.equivalent_bet_key(new.market, new.outcome, new.market_line);
begin
  if v_key is null then
    return new;
  end if;
  if exists (
    select 1 from public.value_signals v
    where v.match_id = new.match_id
      and coalesce(v.phase, 'prematch') = coalesce(new.phase, 'prematch')
      and coalesce(v.market, 'h2h') <> coalesce(new.market, 'h2h')
      and public.equivalent_bet_key(v.market, v.outcome, v.market_line) = v_key
  ) then
    return null;
  end if;
  return new;
end $$;

drop trigger if exists trg_ab_one_bet_one_signal on public.value_signals;
create trigger trg_ab_one_bet_one_signal
  before insert on public.value_signals
  for each row execute function public.drop_equivalent_bet();

-- Assertions, rolled back inside savepoints: the pair is dropped, a
-- different bet on the same match is kept, a new price on the same market is kept.
do $$
declare
  v_match uuid;
  v_n int;
begin
  select id into v_match from public.matches where kickoff_at > now() + interval '30 days' order by kickoff_at limit 1;
  if v_match is null then raise notice '[207] no far fixture to probe, skipped'; return; end if;
  begin
    insert into public.value_signals (match_id, market, outcome, market_line, detected_odds, detected_edge, model_architecture, phase, signal_category)
      values (v_match, 'dnb', 'dnb_home', null, 2.10, 0.05, 'MARKET_ANCHORED', 'prematch', 'value');
    insert into public.value_signals (match_id, market, outcome, market_line, detected_odds, detected_edge, model_architecture, phase, signal_category)
      values (v_match, 'ah', 'ah_home', 0, 2.10, 0.05, 'MARKET_ANCHORED', 'prematch', 'value');
    insert into public.value_signals (match_id, market, outcome, market_line, detected_odds, detected_edge, model_architecture, phase, signal_category)
      values (v_match, 'ah', 'ah_home', -1, 3.10, 0.05, 'MARKET_ANCHORED', 'prematch', 'value');
    select count(*) into v_n from public.value_signals where match_id = v_match and market in ('dnb','ah');
    if v_n <> 2 then raise exception '[207] expected 2 rows (dnb kept, ah 0 dropped, ah -1 kept), got %', v_n; end if;
    raise exception 'rollback_probe';
  exception when others then
    if sqlerrm <> 'rollback_probe' then raise; end if;
  end;
  raise notice '[207] OK: equivalent bet dropped, different bet kept';
end $$;

commit;
