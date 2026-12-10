-- 204: API-Football's 'betano' is not a UK price. APPLIED 9 Dec 2026.
--
-- It is Betano's international book, not betano.co.uk. Over 48 fixtures both
-- feeds quoted on 9 Dec, its 1X2 margin averaged 5.4% against Betano UK's
-- 13.8% (The Odds API, 'betano_uk'), every one of the 48 was thinner, and not
-- one price matched. It was the named book on 716 of 2,400 signals in the 30
-- days before. It joins NON_UK_BOOKS in lib/marketAnchor.js (counts towards
-- the panel, never sets the price) and leaves is_takeable_book here, so the
-- boards stop showing it as the best price. Betano UK is unchanged.
--
-- After applying, rebuild the board's partial index, OUTSIDE a transaction:
--   reindex index concurrently public.idx_odds_board_takeable;

create or replace function public.is_takeable_book(p_book text)
returns boolean
language sql
immutable parallel safe
set search_path to 'public', 'pg_catalog'
as $function$
  select lower(coalesce(p_book, '')) = any (array[
    'bet365', 'williamhill', 'betvictor', 'unibet_uk', 'betfair_sb_uk',
    'paddypower', 'skybet', '10bet',
    'coral', 'ladbrokes_uk', 'betfred_uk', 'boylesports', 'betway',
    'livescorebet', 'virginbet', 'betano_uk', 'sport888'
  ]);
$function$;
