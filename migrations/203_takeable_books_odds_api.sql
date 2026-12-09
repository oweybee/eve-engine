-- 203 — let the UK books from The Odds API show as best prices on the boards.
--
-- STATUS: WRITTEN, NOT APPLIED. Apply it AFTER the Odds API feed is running
-- (ODDS_API_KEY set and the "Ingest odds — The Odds API" step green for a day).
-- Applied before then it changes nothing on screen, because these books have
-- written no rows for upcoming fixtures since 10 Oct.
--
-- WHAT IT DOES. is_takeable_book() decides which books fixture_board() (and so
-- /fixtures, /predictions, the homepage rails) may name as the best price. It
-- held nine books, all fed by API-Football or the old Odds API feed. This adds
-- the UK-licensed books only The Odds API carries.
--
-- WHAT IT DOES NOT DO. It does not touch BETTABLE_BOOKS in lib/marketAnchor.js,
-- which decides what may TRIGGER a value signal and so what reaches the PRIME
-- record. That stays an owner decision, made after the feed is measured.
-- Until then a board can show a better price at, say, Coral than the price a
-- value pick was flagged at. That is true, and it is the "prices only" mode.
--
-- NOT ADDED, ON PURPOSE:
--   betfair_ex_uk, smarkets, matchbook  exchanges: pre-commission prices and
--                                       resting stake, not a takeable quote
--                                       (EXCLUDED_BOOKS in lib/marketAnchor.js)
--   casumo, grosvenor, leovegas         UK-licensed, but casino-first brands
--                                       few readers bet football with. Add them
--                                       here if the owner wants them.
--
-- THE INDEX MUST BE REBUILT. idx_odds_board_takeable is a partial index whose
-- WHERE calls is_takeable_book(bookmaker). The function is IMMUTABLE, so
-- Postgres trusts the index's existing contents: replace the function without
-- rebuilding and rows from the new books are simply missing from the index,
-- and fixture_board() silently never sees them. REINDEX ... CONCURRENTLY
-- cannot run inside a transaction, so run the two statements separately.

create or replace function public.is_takeable_book(p_book text)
returns boolean
language sql
immutable parallel safe
set search_path to 'public', 'pg_catalog'
as $function$
  select lower(coalesce(p_book, '')) = any (array[
    -- already takeable
    'bet365', 'williamhill', 'betvictor', 'unibet_uk', 'betfair_sb_uk',
    'paddypower', 'skybet', 'betano', '10bet',
    -- The Odds API, UK region (203)
    'coral', 'ladbrokes_uk', 'betfred_uk', 'boylesports', 'betway',
    'livescorebet', 'virginbet', 'betano_uk', 'sport888'
  ]);
$function$;

-- Run on its own, outside a transaction:
reindex index concurrently public.idx_odds_board_takeable;

-- Check (expect true for coral, false for smarkets):
--   select public.is_takeable_book('coral'), public.is_takeable_book('smarkets');
