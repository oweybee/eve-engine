-- 208: UK books from The Odds API survive an API-Football refresh, and count
-- when a pick's price is re-checked.
--
-- STATUS: APPLIED 26 Dec 2026, 10:06 UTC, with the owner's approval. Do not re-run.
--
-- 1. ingest_fixture_odds() is called only by the refresh-odds edge function,
--    which carries the ten API-Football books. It deleted from odds_latest
--    EVERY book missing from that payload, so every refresh wiped Coral, Sky
--    Bet, Paddy Power and the rest minutes after ingestOddsApi.js wrote them:
--    5,689 UK quotes on 26 Dec before 09:12, 24,180 on 19 Dec. A refresh may
--    now only drop a book its own feed supplies. Others age out by policy in
--    expire_stale_quotes(), as before.
--
-- 2. v_signal_price_check re-priced every pick against five books, so a pick
--    found at Coral, Unibet or Virgin Bet was marked 'edge_gone' while that
--    book still offered it. It also still counted 'betano', the international
--    price migration 204 ruled is not one a UK reader can take. It reads
--    prime_post_books() now, the same list the publisher uses.
--
-- Both edits are made to the deployed definitions, and the migration refuses
-- to run if either has changed underneath it. No table, cron job or grant
-- moves. To revert, swap the two pairs of strings back.

begin;

do $mig$
declare
  d text; n text;
  a1 text := E'and ol.bookmaker <> ''apifootball_live''\n       and ol.market in (select distinct market from q)';
  b1 text := E'and ol.bookmaker = any (array[''bet365'',''marathonbet'',''pinnacle'',''williamhill'',''1xbet'',''betano'',''dafabet'',''betvictor'',''sbo'',''betfair_sb_uk''])\n       and ol.market in (select distinct market from q)';
  a2 text := 'ARRAY[''bet365''::text, ''williamhill''::text, ''betvictor''::text, ''betfair_sb_uk''::text, ''betano''::text]';
begin
  d := pg_get_functiondef('public.ingest_fixture_odds(uuid,jsonb,timestamptz)'::regprocedure);
  n := replace(d, a1, b1);
  if n = d then raise exception '208: ingest_fixture_odds is not the version this edits'; end if;
  execute n;

  d := pg_get_viewdef('public.v_signal_price_check'::regclass);
  n := replace(d, a2, 'public.prime_post_books()');
  if n = d then raise exception '208: v_signal_price_check is not the version this edits'; end if;
  execute 'create or replace view public.v_signal_price_check with (' ||
    coalesce((select array_to_string(reloptions, ',') from pg_class where oid = 'public.v_signal_price_check'::regclass), 'security_barrier=false')
    || ') as ' || n;
end $mig$;

commit;
