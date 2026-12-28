# Security Audit Report: schemas, migrations, compute layer

Run: 13 Dec 2026 (scheduled). Supersedes the 6 Dec report in draft PR #215 and the report from #196.

Scope: every `.sql` under `migrations/` (including `migrations/ledger/`, 323 files); the live Supabase project `MaxEdge Project`, using read-only catalog queries and the security advisor; `computeValues.js` and `lib/supabaseClient.js`.
The task names `engine/computeValues.js`, but the file is at the repo root (`computeValues.js`).

## Summary

**Nothing has changed since 6 Dec.** None of the five findings below has been fixed, and the six migration/engine commits since then (`202`–`207`, #216, #218, #222–#225) add no new issues:
- `205_pick_first_seen.sql`: new table `pick_first_seen` enables RLS, has a SELECT-only policy, and revokes all client grants before granting SELECT. **Pass.**
- `206_league_base_rates_cached.sql`: materialized view `open_layer.mv_league_base_rates` is granted SELECT to `anon`/`authenticated`. It holds league-level aggregates only, and the `public` view in front of it is `security_invoker`. Info only, by design.
- `207_one_bet_one_signal.sql`: both new functions set `search_path`. **Pass.**
- `computeValues.js`: the new `recordFirstSeen` write checks `{ error }`, catches exceptions, and cannot fail the run. **Pass.**

**No live exposure was found.** Every table in `public` has RLS enabled in production. `anon` and `authenticated` hold no INSERT, UPDATE or DELETE grant on any engine table, and the `ML_ENSEMBLE` / Dixon-Coles rows can be read by clients but not written. The findings are repo drift and defence-in-depth gaps.

| # | Severity | Issue | Location | Status vs 6 Dec |
|---|----------|-------|----------|----------------|
| 1 | Medium (repo drift) | 19 tables have no `ENABLE ROW LEVEL SECURITY` anywhere in the repo | see §1 | Still open |
| 2 | Low | 8 live functions have a mutable `search_path`, 3 of them added since the last audit | `migrations/193_player_is_sub_from_lineup.sql` and others | Still open |
| 3 | Low | `band_calibration_service_only` policy is `FOR ALL TO public USING (true)` | `migrations/096_band_calibration_tracking.sql:66` | Still open |
| 4 | Low | `computeValues.js` ignores `{ error }` on 4 Supabase calls | `computeValues.js:1125`, `1131`, `1207`, `1217` | Still open |
| 5 | Info | `obscore_*` objects allow anonymous writes and are not tracked in the repo | live DB only | Still open |

## 1. Tables with no RLS statement in the repo

Every `CREATE TABLE` was matched against any `ALTER TABLE … ENABLE ROW LEVEL SECURITY` in any migration. In production, all of these tables have RLS **on**: the query for public tables with `relrowsecurity = false` returned 0 rows.

New tables since #196 (`team_follows`, `lineup_alert_state`, `lineup_dm_log` in 197) **do** enable RLS. **Pass.**

`team_statistics` and `referee_stats` from the earlier list are now covered by `migrations/ledger/20260630160855_rls_policies_reference_tables.sql`.

Numbered migrations with no RLS statement:

| Table | Created in |
|---|---|
| recommendations, odds_snapshots | 002_intelligence_platform.sql |
| value_signals | 006_value_signals.sql |
| performance_summary | 007_performance_summary.sql |
| engine_plan | 014_engine_plan.sql |
| posted_signals | 015_posted_signals.sql |
| team_elo | 031_team_elo.sql |
| inplay_baseline | 032_inplay_baseline.sql |
| paper_models | 050_paper_trade_harness.sql |
| mx_team_match | 051_paper_trade_writer.sql |

Ledger-only tables. These were applied out-of-band, and the ledger is "do not re-apply":

| Table | Created in |
|---|---|
| team_stats_cache | ledger/20260619164631_014_ml_ensemble_columns.sql. It has an `anon_read` policy but no enable statement |
| fixture_mapping | ledger/20260625115327_create_fixture_mapping.sql |
| match_predictions | ledger/20260625115329_create_match_predictions.sql |
| team_stats | ledger/20260625115332_create_team_stats.sql |
| lineups | ledger/20260625115545_create_lineups.sql |
| research_team_ids, research_match_ratings | ledger/20260805170742_research_pi_ratings_layer.sql |
| research_dc_params, research_dc_global | ledger/20260805174014_research_dc_mle_fitter.sql |

**Risk:** if the database is rebuilt from the repo (branch DB, staging, disaster recovery), these tables come up with RLS off. Supabase then exposes them to `anon` through PostgREST, both read and write, if default grants apply. These include the public ticker tables (`value_signals`, `odds_snapshots`, `recommendations`) and the `lineups` table that user lineup alerts read.

**Remediation:** add `migrations/208_rls_backfill.sql`. It is idempotent and a no-op in production:

```sql
do $$
declare t text;
begin
  foreach t in array array[
    'recommendations','odds_snapshots','value_signals','performance_summary',
    'engine_plan','posted_signals','team_elo','inplay_baseline','paper_models',
    'mx_team_match','team_stats_cache','fixture_mapping','match_predictions',
    'team_stats','lineups','research_team_ids','research_match_ratings',
    'research_dc_params','research_dc_global']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
    end if;
  end loop;
end $$;
```

Also dump the live policies for these tables (`select * from pg_policies where tablename = any(...)`) into the same migration, so that a rebuild reproduces production reads.

## 2. `ML_ENSEMBLE` / Dixon-Coles rows: read preserved, public writes blocked (pass)

Live rows: `value_signals` has `DIXON_COLES` × 1,028 and `INPLAY_DIXON_COLES` × 2,576. No `ML_ENSEMBLE` rows exist in either table. `computed_values` currently has no `ML_ENSEMBLE` or Dixon-Coles rows. The `model_architecture` CHECKs that allow these values are in 022, 023, 025, 028, 030, 032, 038, 039 and 055.

| Table | RLS | anon / authenticated grants | Policies |
|---|---|---|---|
| value_signals | on | SELECT, REFERENCES, TRIGGER | `tiered_read_value_signals`, `pending_needs_a_publishing_architecture`, `withhold_unconfirmed_prices` (all SELECT) |
| computed_values | on | SELECT, REFERENCES, TRIGGER | `tiered_read_computed_values` (SELECT) |
| matches (fixtures) | on | SELECT, REFERENCES, TRIGGER | `public_read_matches` (SELECT) |

No INSERT, UPDATE or DELETE grant and no write policy exists for client roles. All writes go through the service-role client.

## 3. Functions with a mutable `search_path` (Low)

Security advisor lint `0011`: `pms_starter_from_lineup`, `pms_is_sub_from_lineup` and `lineups_resync_is_sub` (all from `migrations/193_player_is_sub_from_lineup.sql:17,33,49`); `rung_rules_cutover` and `rung_capped_market` (`ledger/20261025190256_…`); `record_band`, `record_band_match` and `league_season_start` (no repo file found).

**Remediation:** in the next migration, add `set search_path = public, pg_catalog` to each `create or replace function`, or run `alter function public.<name>(<args>) set search_path = public, pg_catalog;`. This matches the convention used in 161, 195 and 197.

## 4. `band_calibration_service_only` targets `public` (Low)

`migrations/096_band_calibration_tracking.sql:66` creates a policy that is `FOR ALL` with `USING (true) WITH CHECK (true)` and has no `TO` clause, so it applies to `PUBLIC`. Today it does nothing, because line 68 revokes all grants from `anon` and `authenticated`, and the live check confirms they hold none. A later broad `grant … to authenticated` would turn it into full public write access.

**Remediation:**

```sql
drop policy if exists band_calibration_service_only on public.band_calibration;
create policy band_calibration_service_only on public.band_calibration
  for all to service_role using (true) with check (true);
```

## 5. `computeValues.js`: client guard (pass) and unchecked errors (Low)

- **Guard: pass.** `lib/supabaseClient.js` throws on a missing `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY`, caches a singleton, and disables session refresh. `main()` loads it lazily (`computeValues.js:1238`). The entry point's `.catch` logs and exits with code 1 (`computeValues.js:1418`). Errors in one match are isolated by `Promise.allSettled` in `withPool` (`computeValues.js:1228`). supabase-js returns network failures as `{ error }` and does not throw, so a connection that drops briefly cannot crash the runtime.
- **Gap.** Because those calls do not throw, four of them fail silently:
  - `fetchStatsLookups` (`computeValues.js:1125`, `1131`): on error the team and referee maps are empty, and the run prices with no stats.
  - `updateBetOfDay` (`computeValues.js:1207`, `1217`): the reset and the set are both unchecked. A failure between them leaves the site with no bet of the day and logs nothing.

  **Remediation:** destructure `error`. In `fetchStatsLookups`, throw on error, as `fetchMatchesForComputation` and `fetchEloLookup` already do. In `updateBetOfDay`, log a warning.

## 6. `obscore_*` objects (Info)

These objects are live in this project but have no file in the repo:
- `obscore_answers` lets `anon` and `authenticated` INSERT, limited to `day` within ±1 of today.
- 8 `SECURITY DEFINER` RPCs callable by `anon` write to `obscore_leagues`, `obscore_league_members`, `obscore_daily_scores` and `obscore_push_subs`. Their identity is a `p_player uuid` supplied by the client, not `auth.uid()`.

Inputs are bounded (score 0–700, text truncated), and `player_id` is not selectable by `anon`. The design looks intentional for an anonymous game. However, anyone who learns a player UUID can post that player's score, leave their leagues or rename their team.

**Recommendation:** commit these objects to the repo so they are reviewed, and confirm that no read path exposes `player_id`.

## Not checked

- The 45 anon-executable `SECURITY DEFINER` read functions flagged by the advisor were only screened for writes. The only writers callable by `anon` are the `obscore_*` RPCs. Their tier gating was not re-audited one by one.
- The 60 RLS-enabled tables that have no policy deny all client access, which is the intended default for engine tables. They were not reviewed individually.
- The materialized views `prime_curve_points` and `mx_market_rankings` are selectable by `anon` by design (migration 196). Materialized views cannot carry RLS, so they are listed here only.
