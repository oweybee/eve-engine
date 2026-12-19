-- 208: two fixes from the 19 Dec Brighton v Ipswich PRIME alert (cards O3.5).
--
-- 1. prime_book_label() named only five books and fell back to the raw key,
--    so every Odds API book printed as e.g. "unibet_uk" in Discord and on the
--    PRIME card. It now mirrors BOOKMAKER_LABEL in lib/bookmakers.js, which is
--    the one place a label is declared; engine.primebooklabel.test.js fails if
--    the two drift. An unknown key still falls back to itself.
--
-- 2. API-Football's "bet365" CARDS prices are not bet365's. Measured over the
--    24h to 19 Dec 14:00 UTC: 67 of 74 bet365 cards lines that had a 1xbet line
--    at the same point were IDENTICAL to 1xbet at the same fetch. Corners (6 of
--    209), Asian handicap (4 of 841), double chance and draw no bet do not show
--    it, so only cards is refused. The Odds API sells no bet365 for UK football
--    (bet365_au only), so API-Football is our only bet365 feed and these rows
--    are dropped at ingest rather than replaced. Existing rows are removed from
--    odds_extra_latest so nothing reads them before they would have aged out;
--    the odds_extra change log keeps its history.

create or replace function public.prime_book_label(k text) returns text
language sql immutable set search_path to 'public','extensions'
as $f$
  select case k
    when 'apifootball_live' then 'Live feed (aggregated)'
    when 'bet365' then 'Bet365'
    when 'betfair_sb_uk' then 'Betfair SB'
    when 'betfair_ex_uk' then 'Betfair Exch'
    when 'williamhill' then 'William Hill'
    when 'paddypower' then 'Paddy Power'
    when 'skybet' then 'Sky Bet'
    when 'coral' then 'Coral'
    when 'ladbrokes_uk' then 'Ladbrokes'
    when 'betfred_uk' then 'Betfred'
    when 'boylesports' then 'BoyleSports'
    when 'betway' then 'Betway'
    when 'betvictor' then 'BetVictor'
    when 'unibet_uk' then 'Unibet'
    when 'virginbet' then 'Virgin Bet'
    when '888sport' then '888sport'
    when 'sport888' then '888sport (UK)'
    when 'leovegas' then 'LeoVegas'
    when 'casumo' then 'Casumo'
    when 'grosvenor' then 'Grosvenor'
    when 'livescorebet' then 'LiveScore Bet'
    when 'smarkets' then 'Smarkets'
    when 'matchbook' then 'Matchbook'
    when 'pinnacle' then 'Pinnacle'
    when 'betsson' then 'Betsson'
    when 'betano' then 'Betano'
    when 'betano_uk' then 'Betano (UK)'
    when 'marathonbet' then 'MarathonBet'
    when 'superbet' then 'Superbet'
    when 'dafabet' then 'Dafabet'
    when '1xbet' then '1xBet'
    when 'sbo' then 'SBO'
    when '10bet' then '10bet'
    when 'coolbet' then 'Coolbet'
    else k end
$f$;

create or replace function public.ingest_fixture_odds_extra(p_match_id uuid, p_rows jsonb, p_fetched_at timestamp with time zone default now())
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_catalog'
as $function$
declare w int := 0; c int := 0;
begin
  if p_rows is null or jsonb_array_length(p_rows) = 0 then return jsonb_build_object('written', 0, 'changed', 0); end if;

  -- See 208 header: API-Football bet365 cards prices copy 1xbet. Refused here.
  p_rows := coalesce((select jsonb_agg(e) from jsonb_array_elements(p_rows) e
                      where not (e->>'bookmaker' = 'bet365' and e->>'market' = 'cards')), '[]'::jsonb);
  if jsonb_array_length(p_rows) = 0 then return jsonb_build_object('written', 0, 'changed', 0); end if;

  insert into public.odds_extra (match_id, bookmaker, market, market_line, home_odds, draw_odds, away_odds, fetched_at)
  select distinct on (r.bookmaker, r.market, r.market_line) p_match_id, r.bookmaker, r.market, r.market_line, r.home_odds, r.draw_odds, r.away_odds, p_fetched_at
  from jsonb_to_recordset(p_rows) as r(bookmaker text, market text, market_line numeric, home_odds numeric, draw_odds numeric, away_odds numeric)
  where not exists (
    select 1 from public.odds_extra_latest ol
     where ol.match_id = p_match_id and ol.bookmaker = r.bookmaker and ol.market = r.market
       and ol.market_line is not distinct from r.market_line
       and ol.home_odds = r.home_odds and ol.draw_odds is not distinct from r.draw_odds and ol.away_odds = r.away_odds);
  get diagnostics c = row_count;

  insert into public.odds_extra_latest (match_id, bookmaker, market, market_line, home_odds, draw_odds, away_odds, confirmed_at)
  select distinct on (r.bookmaker, r.market, r.market_line) p_match_id, r.bookmaker, r.market, r.market_line, r.home_odds, r.draw_odds, r.away_odds, p_fetched_at
  from jsonb_to_recordset(p_rows) as r(bookmaker text, market text, market_line numeric, home_odds numeric, draw_odds numeric, away_odds numeric)
  on conflict (match_id, bookmaker, market, market_line) do update
    set home_odds = excluded.home_odds, draw_odds = excluded.draw_odds, away_odds = excluded.away_odds, confirmed_at = excluded.confirmed_at;
  get diagnostics w = row_count;
  -- No expiry step: every reader filters on confirmed_at freshness, so a quote a
  -- refresh stops returning simply ages out.
  return jsonb_build_object('written', w, 'changed', c);
end $function$;

delete from public.odds_extra_latest where bookmaker = 'bet365' and market = 'cards';

do $$ begin
  assert public.prime_book_label('unibet_uk') = 'Unibet', 'unibet_uk label';
  assert public.prime_book_label('not_a_book') = 'not_a_book', 'fallback';
  assert not exists (select 1 from public.odds_extra_latest where bookmaker = 'bet365' and market = 'cards'), 'bet365 cards rows remain';
end $$;
