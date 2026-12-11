-- 205: pick_first_seen — the first moment a selection rated WATCH or better.
--
-- WHY (owner, 11 Dec 2026: "Well it's flagged to become a Watch?").
-- A card shows "Flagged HH:MM" from value_signals.detected_at. value_signals
-- is written only for legs that pass the market-anchored gate (edge >= 2%,
-- fair chance >= 30%, price <= 4.50, 6+ books), but the boards rate every
-- priced leg. So a WATCH like a 3.75 draw (fair chance 28%) sits on the board
-- with no flag time, and computed_values keeps one row per match and
-- overwrites it every run, so the moment is lost.
--
-- This table keeps that moment. The engine inserts a row the first time it
-- rates a leg WATCH, EDGE or PRIME (computeValues.recordFirstSeen) and never
-- updates it: ON CONFLICT DO NOTHING. It is a fact about when, not a score.
--
-- NO RUNG AND NO PRICE ARE STORED, deliberately. The table is readable by
-- every seat because the card that reads it is drawn at every seat; a rung
-- keyed by selection would name the bet behind a locked PRIME card.
--
-- Reversible: drop table public.pick_first_seen;

begin;

create table if not exists public.pick_first_seen (
  match_id      uuid        not null references public.matches(id) on delete cascade,
  market        text        not null,
  market_line   numeric,
  outcome       text        not null,
  first_seen_at timestamptz not null default now()
);

create unique index if not exists pick_first_seen_key
  on public.pick_first_seen (match_id, market, market_line, outcome) nulls not distinct;

alter table public.pick_first_seen enable row level security;

drop policy if exists public_read_pick_first_seen on public.pick_first_seen;
create policy public_read_pick_first_seen on public.pick_first_seen
  for select to anon, authenticated using (true);

revoke all on public.pick_first_seen from anon, authenticated;
grant select on public.pick_first_seen to anon, authenticated;

-- The ON CONFLICT target the writer sends must be inferable.
do $$
begin
  insert into public.pick_first_seen (match_id, market, market_line, outcome)
    select id, '__probe__', null, 'x' from public.matches limit 1
    on conflict (match_id, market, market_line, outcome) do nothing;
  delete from public.pick_first_seen where market = '__probe__';
end $$;

commit;
