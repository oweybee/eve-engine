-- Data for the daily player hit-rates video (lib/tiktokPropsMotion.js).
-- Run as the service role (set role service_role;) with {{DATE}} = the UK date
-- (YYYY-MM-DD) and {{FROM}} = the earliest UK kick-off time to include (HH:MI,
-- e.g. 12:00). Returns ONE json row: { fixtures, pages, kits, players }.
--   pages   six stats x lines 1+/2+/3+ (cards 1+ only), top 4 players each,
--           ranked by hits/games then hits then per-90 then minutes; players
--           with 5+ recorded games in their last 10 only.
--   kits    kit colours per club from the newest lineup that has them,
--           preferring a game where the club was at home (its home kit).
--   players [match_id, player_id] pairs for the availability check, which the
--           desk runs BEFORE rendering (anyone out or not in the squad is
--           dropped by removing their rows and re-running).
with fx as materialized (
  select * from player_slate_filtered(2, true, null, null, null, false, null)
  where (kickoff_at at time zone 'Europe/London')::date = date '{{DATE}}'
    and (kickoff_at at time zone 'Europe/London')::time >= time '{{FROM}}'),
ids as (select array_agg(distinct team_api_id) v from fx),
team_cut as materialized (
  select u.tid, c.cut from ids, unnest(ids.v) u(tid)
  cross join lateral (select min(k.ko) cut, count(*) n from (select distinct s.kickoff_at ko from player_match_stats s
    where s.team_api_id = u.tid and s.kickoff_at > now() - interval '240 days' order by s.kickoff_at desc limit 5) k) c
  where c.n >= 5),
available as materialized (
  select distinct r.player_id aid, r.cur_team atid from player_recent_apps r
  join team_cut c on c.tid = r.cur_team
  where r.rn = 1 and r.kickoff_at >= c.cut),
app as (
  select r.player_id pid, r.cur_team tid, r.cur_name pname, r.cur_pos pos, r.kickoff_at ko, r.minutes mins,
    case when r.has_shots then coalesce(r.shots_on,0) end sot,
    case when r.has_shots then coalesce(r.shots_total,0) end shot,
    case when r.has_fouls then coalesce(r.fouls_committed,0) end foul,
    case when r.has_fouls then coalesce(r.fouls_drawn,0) end fd,
    case when r.has_cards then coalesce(r.yellow,0)+coalesce(r.red,0) end card,
    case when r.has_detail and r.cur_pos = 'G' then coalesce(r.saves,0) end sv
  from available a join player_recent_apps r on r.cur_team = a.atid and r.player_id = a.aid where r.rn <= 10),
lng as (
  select pid, tid, pname, ko, mins, s.stat, s.v from app
  cross join lateral (values ('sot',sot),('shot',shot),('foul',foul),('fd',fd),('card',card),('sv',sv)) s(stat, v)),
agg as (
  select pid, max(tid) tid, max(pname) pname, stat, l.line,
    count(v) games, count(*) filter (where v >= l.line) hits,
    sum(v) * 90.0 / nullif(sum(mins) filter (where v is not null), 0) p90, sum(mins) mins,
    jsonb_agg(v order by ko) filter (where v is not null) vals
  from lng cross join (values (1),(2),(3)) l(line)
  where not (stat = 'card' and l.line > 1)
  group by pid, stat, l.line),
ranked as (
  select a.*, x.team_name, x.opponent, x.kickoff_at, x.match_id,
    row_number() over (partition by stat, line order by hits::numeric / games desc, hits desc, p90 desc nulls last, mins desc) rk
  from agg a join fx x on x.team_api_id = a.tid where games >= 5 and hits > 0),
top as (select * from ranked where rk <= 6),
meta(stat, ord, title, unit, plural) as (values
  ('sot',1,'Shots on target','shot on target','shots on target'), ('shot',2,'Shots','shot','shots'),
  ('fd',3,'Fouls won','foul won','fouls won'), ('foul',4,'Fouls committed','foul','fouls'),
  ('sv',5,'Goalkeeper saves','save','saves'), ('card',6,'Cards','card','cards')),
lines as (
  select stat, line, jsonb_agg(jsonb_build_array(pname, team_name, opponent,
    to_char(kickoff_at at time zone 'Europe/London', 'HH24:MI'), vals, pid, match_id) order by rk) rows
  from top group by stat, line),
pages as (
  select m.ord, jsonb_build_object('stat', m.stat, 'title', m.title, 'unit', m.unit, 'plural', m.plural,
    'lines', jsonb_object_agg(l.line::text, l.rows)) page
  from meta m join lines l using (stat) group by m.ord, m.stat, m.title, m.unit, m.plural),
clubs as (select distinct team_name, team_api_id from fx),
kits as (
  select c.team_name, (select l.team_colors from lineups l
      left join matches mt on mt.id::text = l.fixture_id
      left join teams ht on ht.id = mt.home_team_id
      where l.team_name = c.team_name and l.team_colors is not null
      order by (ht.name = c.team_name) desc nulls last, l.fetched_at desc limit 1) col
  from clubs c)
select jsonb_build_object(
  'fixtures', (select count(distinct match_id) from fx),
  'firstKickoff', (select to_char(min(kickoff_at) at time zone 'Europe/London', 'HH24:MI') from fx),
  'pages', (select jsonb_agg(page order by ord) from pages),
  'kits', (select jsonb_object_agg(team_name, col) from kits where col is not null),
  'noKit', (select jsonb_agg(team_name) from kits where col is null)) as data;
