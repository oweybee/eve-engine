# Security Audit Report: schemas, migrations, compute layer

Run: 20 Dec 2026 (scheduled audit). The previous report (#196, 28 Oct 2026) is replaced by this one.

Scope: `migrations/*.sql` (incl. 193–207, added since the last audit), `migrations/ledger/`, the live Supabase project `MaxEdge Project` (read-only catalog queries plus the Supabase security advisor), `computeValues.js` and `lib/supabaseClient.js`.
Note: the task names `engine/computeValues.js`; the file is at repo root, `computeValues.js`.

## Summary

| # | Severity | Issue | Location | New? |
|---|----------|-------|----------|------|
| 1 | Medium | Anon can call `obscore_*` SECURITY DEFINER functions that write rows for any `p_player` uuid the caller passes | live DB, `public.obscore_*` (no source in this repo) | New |
| 2 | Medium (repo drift) | 10 tables have no `ENABLE ROW LEVEL SECURITY` in any migration file | `migrations/002`–`051` | Carried over |
| 3 | Low | 8 functions have a mutable `search_path` | live DB | New |
| 4 | Low | Unchecked Supabase `{ error }` results in compute helpers | `computeValues.js:1125`, `1131`, `1207`, `1217` | Carried over |

**Nothing found exposes engine data to client writes.** Every table in the exposed schemas has RLS on in the live database, and neither `anon` nor `authenticated` has INSERT, UPDATE or DELETE on any of the tables checked.

## 1. `obscore_*` RPCs: write paths keyed on a uuid the client supplies

The Supabase advisor lists 46 SECURITY DEFINER functions that `anon` can execute. Most are read-only board/preview functions and are fine. These ones **write** and take the player identity as an argument, without checking it against `auth.uid()`:

| Function | What a caller can do with someone else's `p_player` |
|---|---|
| `obscore_post_score(p_player, p_day, p_score, p_result, p_grid)` | Post that player's Daily score first (first write wins, so the real score is lost) |
| `obscore_set_team(p_player, p_team)` | Rename that player's team in every league |
| `obscore_leave_league(p_code, p_player)` | Remove that player from a league |
| `obscore_join_league` / `obscore_create_league` | Act as that player |
| `obscore_save_push(...)` (both overloads) | Register push endpoints against that player (up to 5) |

Risk depends on whether player uuids leak. `obscore_league_table` / `obscore_league_tables` build their output from `player_id`. I did not confirm whether the returned JSON includes other members' ids. If it does, any league member can impersonate any other.

None of these functions has a migration in this repo, so they were applied from another codebase or by hand.

Remediation, in order of preference:
1. Have the client sign in (anonymous Supabase auth is enough), then drop `p_player` and use `auth.uid()` inside each function. Revoke `EXECUTE` from `anon`.
2. If players must stay without accounts, issue each player a secret token, store only its hash, and require the token on every write RPC. Never return player ids from the league/rank functions.
3. Commit the function definitions to a migration so they can be reviewed.

## 2. Missing `ENABLE ROW LEVEL SECURITY` in migration files

I compared every `CREATE TABLE` in `migrations/` with the `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` statements in all migrations. **All tables created in 193–207 (`team_follows`, `lineup_alert_state`, `lineup_dm_log`, `pick_first_seen`) enable RLS. Pass.** These older tables still have no `ENABLE` statement in any file:

| Table | Created in | Live RLS | anon/auth write |
|---|---|---|---|
| recommendations | 002_intelligence_platform.sql | on | none |
| odds_snapshots | 002_intelligence_platform.sql | on | none |
| value_signals | 006_value_signals.sql | on | none |
| performance_summary | 007_performance_summary.sql | on | none |
| engine_plan | 014_engine_plan.sql | on | none |
| posted_signals | 015_posted_signals.sql | on | none |
| team_elo | 031_team_elo.sql | on | none |
| inplay_baseline | 032_inplay_baseline.sql | on | none |
| paper_models | 050_paper_trade_harness.sql | on | none |
| mx_team_match | 051_paper_trade_writer.sql | on | none |

`migrations/ledger/` also creates 7 tables without RLS statements (`team_stats_cache`, `fixture_mapping`, `match_predictions`, `lineups`, `research_team_ids`, `research_dc_global`; `team_stats`, `research_match_ratings` and `research_dc_params` no longer exist). The ledger is a record of SQL already applied and is never replayed. All of these tables have RLS on in the live database.

Risk: a database rebuilt from `migrations/` (staging, a branch, disaster recovery) would leave the 10 tables with RLS off. PostgREST would then let `anon` read and write them.

Remediation: add an idempotent migration (`ENABLE` on a table that already has RLS does nothing, so this is safe to run on production):

```sql
alter table public.recommendations      enable row level security;
alter table public.odds_snapshots       enable row level security;
alter table public.value_signals        enable row level security;
alter table public.performance_summary  enable row level security;
alter table public.engine_plan          enable row level security;
alter table public.posted_signals       enable row level security;
alter table public.team_elo             enable row level security;
alter table public.inplay_baseline      enable row level security;
alter table public.paper_models         enable row level security;
alter table public.mx_team_match        enable row level security;
```

Also export the live policies on these tables into the same migration.

## 3. Mutable `search_path` (advisor WARN)

`rung_rules_cutover`, `rung_capped_market`, `record_band`, `record_band_match`, `league_season_start`, `pms_starter_from_lineup`, `pms_is_sub_from_lineup`, `lineups_resync_is_sub`.

Remediation: `alter function public.<name>(<args>) set search_path = public, pg_catalog;` for each. This matters most for any of them that are SECURITY DEFINER.

## 4. `ML_ENSEMBLE` / Dixon-Coles rows

No row in `computed_values` or `value_signals` currently has `model_architecture` equal to `ML_ENSEMBLE` or `Dixon-Coles`. A case-insensitive search found `value_signals` rows tagged `DIXON_COLES` (1,077) and `INPLAY_DIXON_COLES` (2,762), and none tagged `*ENSEMBLE*`. Both tables have RLS on and SELECT-only policies for clients, and `anon`/`authenticated` hold no INSERT/UPDATE/DELETE grant. The engine writes through the service-role client. `matches` is the same. **Pass: clients can read and cannot write.**

## 5. `computeValues.js` client guard

- `lib/supabaseClient.js` throws a clear error when `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` is missing and caches one client. `main()` ends in `.catch(... process.exit(1))`, and `withPool` isolates per-match failures with `Promise.allSettled`. A dropped connection produces a logged error or a clean exit, not an unhandled crash. **Pass.**
- New since the last audit: `recordFirstSeen` (writes `pick_first_seen`) checks `{ error }` and wraps the call in try/catch, so it cannot fail the run. **Pass.**
- Still open (Low): these helpers ignore `{ error }`, so a brief outage passes silently instead of being reported:
  - `fetchStatsLookups` (`computeValues.js:1125`, `1131`): on error the stats maps come back empty and the run prices without team/referee stats.
  - `updateBetOfDay` (`computeValues.js:1207`, `1217`): the reset and the new set are unchecked. A failure between them leaves no bet of the day.

  Remediation: destructure `error` and throw for the stats fetches (as `fetchMatchesForComputation` and `fetchEloLookup` already do). In `updateBetOfDay`, log the error and skip the reset if it fails.

## Not checked

- I did not read the full body of every anon-executable SECURITY DEFINER function. Only the `obscore_*` write functions were inspected.
- The advisor's 63 `rls_enabled_no_policy` INFO findings were not reviewed one by one. These tables deny all client access, which is the intended state for service-role-only tables.
