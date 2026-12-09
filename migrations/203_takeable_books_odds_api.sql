-- 203 — let the UK books from The Odds API show as best prices on the boards.
--
-- STATUS: WRITTEN, NOT APPLIED. Apply it when eve-engine PR #216 merges (the
-- same change lets these books trigger signals). Applied early it changes
-- nothing on screen: these books have written no rows since 10 Oct.
--
-- WHAT IT DOES. is_takeable_book() decides which books fixture_board() (and so
-- /fixtures, /predictions, the homepage rails) may name as the best price. It
-- held nine books, all fed by API-Football or the old Odds API feed. This adds
-- the UK-licensed books only The Odds API carries.
--
-- AND IT KEEPS THE RECORD IN STEP WITH THE ENGINE. As of 9 Dec 2026 these
-- books are in BETTABLE_BOOKS (lib/marketAnchor.js) and can TRIGGER PRIME, EDGE
-- and WATCH. price_was_takeable() is the record's check that a published price
-- was really standing at a UK book; it kept its own copy of the old list, so a
-- signal flagged at Coral would have been judged "no UK book had this price"
-- and fallen out of the takeable record. It is rewritten below with the same
-- books. APPLY THIS IN THE SAME HOUR AS THE ENGINE CHANGE MERGES, or the first
-- Odds API signals are filed as untakeable.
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

create or replace function public.price_was_takeable(p_match_id uuid, p_market text, p_market_line numeric, p_selection text, p_at timestamp with time zone, p_price numeric, p_window interval default '00:30:00'::interval)
returns boolean
language sql
stable
set search_path to 'public', 'pg_catalog'
as $function$
  -- The quote each UK book was STANDING at when we published (202). p_window is
  -- kept for the signature and no longer used. Book list widened in 203 to
  -- match BETTABLE_BOOKS in lib/marketAnchor.js.
  select case when max(px) is null then null else p_price <= max(px) * 1.001 end
  from (
    select distinct on (o.bookmaker)
      case
        when p_selection in ('home', 'over', 'btts_yes', 'dc_1x', 'dnb_home', 'ah_home') then o.home_odds
        when p_selection in ('draw', 'dc_12')                                          then o.draw_odds
        else o.away_odds
      end as px
    from (
      select match_id, market, market_line, bookmaker, home_odds, draw_odds, away_odds, fetched_at from public.odds
       where coalesce(p_market, 'h2h') not in ('dc', 'dnb', 'ah', 'corners', 'cards', 'bookings')
      union all
      select match_id, market, market_line, bookmaker, home_odds, draw_odds, away_odds, fetched_at from public.odds_extra
       where p_market in ('dc', 'dnb', 'ah', 'corners', 'cards', 'bookings')
    ) o
    where o.match_id = p_match_id
      and coalesce(o.market, 'h2h') = case coalesce(p_market, 'h2h') when 'bookings' then 'cards' else coalesce(p_market, 'h2h') end
      and coalesce(o.market_line, -1) = coalesce(p_market_line, -1)
      and o.fetched_at <= p_at + interval '2 minutes'
      and o.fetched_at >  p_at - interval '24 hours'
      and o.bookmaker = any (array['bet365','williamhill','betvictor','unibet_uk','betfair_sb_uk',
                                   'paddypower','skybet','betano','10bet','dafabet','sbo','marathonbet',
                                   'coral','ladbrokes_uk','betfred_uk','boylesports','betway',
                                   'livescorebet','virginbet','betano_uk','sport888'])
    order by o.bookmaker, o.fetched_at desc
  ) q
  where px > 1;
$function$;

-- Run on its own, outside a transaction:
reindex index concurrently public.idx_odds_board_takeable;

-- Check (expect true for coral, false for smarkets):
--   select public.is_takeable_book('coral'), public.is_takeable_book('smarkets');
--   select public.price_was_takeable(<a coral-flagged signal's args>);  -- not null
