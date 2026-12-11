-- 206: cache the league baselines the match page's Form tab reads.
--
-- WHY (owner, 11 Dec 2026: "Form and goals takes a few seconds still").
-- public.v_league_base_rates re-aggregates every match_stats jsonb row on
-- each request: measured 2.07-2.17s from the anon seat for 43 rows. Until it
-- answers, every bar on the Form tab reads "no league baseline".
--
-- A materialized view holds the same rows; the public view keeps its name and
-- columns and reads from it, so no frontend change is needed. pg_cron
-- refreshes it at :17 and :47 (CONCURRENTLY, so reads never block). A
-- baseline is an average over hundreds of games per league; 30 minutes of
-- staleness changes nothing a reader can see.
--
-- Reversible:
--   create or replace view public.v_league_base_rates with (security_invoker = true)
--     as select league_id, league, country, games, corners, yellows, shots,
--        shots_on_target, fouls, offsides, goals, last_fetch
--        from open_layer.v_league_base_rates;
--   select cron.unschedule('refresh-league-base-rates');
--   drop materialized view open_layer.mv_league_base_rates;

begin;

create materialized view if not exists open_layer.mv_league_base_rates as
  select * from open_layer.v_league_base_rates;

create unique index if not exists mv_league_base_rates_league_id
  on open_layer.mv_league_base_rates (league_id);

grant select on open_layer.mv_league_base_rates to anon, authenticated;

create or replace view public.v_league_base_rates with (security_invoker = true) as
  select league_id, league, country, games, corners, yellows, shots,
         shots_on_target, fouls, offsides, goals, last_fetch
  from open_layer.mv_league_base_rates;

select cron.schedule('refresh-league-base-rates', '17,47 * * * *',
  $$refresh materialized view concurrently open_layer.mv_league_base_rates$$);

commit;
