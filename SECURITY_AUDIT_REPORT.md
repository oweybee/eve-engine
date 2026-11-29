# Security Audit Report — schemas, migrations, compute layer

## Re-audit 2026-11-29

Scope: `migrations/*.sql` (190 files), `migrations/ledger/*.sql` (128 files), the live `MaxEdge Project` database (read-only catalog queries only), `computeValues.js`, `lib/supabaseClient.js`. The task names `engine/computeValues.js`; the file is at the repo root.

**No live exposure.** All 116 `public` tables have RLS on. `anon` has no INSERT/UPDATE/DELETE privilege on any of them. `authenticated` can write only to `bets`, `bankroll_transactions`, `preferences`, `user_bookmakers` and `telegram_links`, and every write policy on those tables is scoped to `auth.uid() = user_id`.

**Nothing has changed since the 2026-11-22 re-audit (draft PR #212).** No commits to `migrations/`, `computeValues.js` or `lib/` since then, and none of the open items has been fixed. Draft PRs #141, #167, #200 and #212 carry the same findings, and this report replaces them, so they can be closed.

| # | Severity | Issue | Location | Open since |
|---|----------|-------|----------|------------|
| 1 | Medium (repo drift) | 16 live tables have no `ENABLE ROW LEVEL SECURITY` in any migration file | see 1 | 2026-10-11 |
| 2 | Low | `{ error }` ignored on 4 Supabase calls | `computeValues.js:1068`, `:1074`, `:1149`, `:1159` | 2026-10-11 |
| 3 | Low | `band_calibration_service_only` policy is `ALL` to role `public` with `using (true)` | live DB | 2026-10-18 |
| 4 | Info | `rls_auto_enable()` event trigger is live but not defined in the repo | live DB | 2026-11-22 |

### Passed

- **New tables (migrations 193–202).** `team_follows`, `lineup_alert_state` and `lineup_dm_log` enable RLS (`197_lineup_alerts.sql:29,41,59`), have own-row read policies, and revoke writes from `anon`/`authenticated`.
- **`ML_ENSEMBLE` / Dixon-Coles rows.**
  - `fixture_predictions` holds 1,321 `ML_ENSEMBLE` rows. RLS is on, and its only policy is `paid_read_fixture_predictions` (SELECT, authenticated, tier-gated).
  - `value_signals` holds 906 `DIXON_COLES` and 2,330 `INPLAY_DIXON_COLES` rows. RLS is on, and its policies are SELECT-only for `anon`/`authenticated`.
  - `paper_models` holds `DIXON_COLES`, `DC_MLE` and `MXDC_V1` rows and is limited to service_role.
  - No write privilege for `anon` or `authenticated` on any of these. Client reads work and public writes are blocked.
- **`computeValues.js` client guard.** `lib/supabaseClient.js` checks `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, throws if either is missing, and caches a singleton. `main()` loads it lazily (`computeValues.js:1180`). The top-level `.catch(... process.exit(1))` (`:1355-1363`) turns any failure into a logged exit. `withPool` uses `Promise.allSettled` (`:1170`) so one failing match does not affect the others. supabase-js returns network failures as `{ error }` instead of throwing, so a brief connection drop cannot crash the runtime. `node --check computeValues.js` passes.

### 1. Missing `ENABLE ROW LEVEL SECURITY` in migrations

Every table below has RLS on in the live database, most likely through `rls_auto_enable()` (item 4). A database rebuilt from the repo (branch DB, staging, disaster recovery) would create them with RLS off, and on Supabase that makes them readable and writable by `anon`.

- Numbered migrations: `recommendations`, `odds_snapshots` (002), `value_signals` (006), `performance_summary` (007), `engine_plan` (014), `posted_signals` (015), `team_elo` (031), `inplay_baseline` (032), `paper_models` (050), `mx_team_match` (051).
- Only in `migrations/ledger/`: `team_stats_cache`, `fixture_mapping`, `match_predictions`, `lineups`, `research_team_ids`, `research_dc_global`.

Remediation: add one idempotent migration. Enabling RLS on a table that already has it does nothing, so this is safe to apply to production.

```sql
-- 203_rls_backfill.sql
do $$
declare t text;
begin
  foreach t in array array[
    'recommendations','odds_snapshots','value_signals','performance_summary',
    'engine_plan','posted_signals','team_elo','inplay_baseline','paper_models',
    'mx_team_match','team_stats_cache','fixture_mapping','match_predictions',
    'lineups','research_team_ids','research_dc_global']
  loop
    execute format('alter table if exists public.%I enable row level security', t);
  end loop;
end $$;
```

### 2. Ignored Supabase errors in `computeValues.js`

- `fetchStatsLookups` (`:1068`, `:1074`): if the `team_statistics` or `referee_stats` read fails, the maps come back empty and the cycle prices matches without team or referee stats, and nothing is logged.
- `updateBetOfDay` (`:1149`, `:1159`): if the reset succeeds and the set fails, there is no bet of the day.

None of these can crash the process. They fail without a trace. Remediation: destructure `error` and throw, as `fetchMatchesForComputation` and `fetchEloLookup` already do:

```js
const { data: teamStats, error } = await supabase.from('team_statistics').select('*');
if (error) throw new Error(`fetchStatsLookups[team_statistics]: ${error.message}`);
```

### 3. `band_calibration_service_only` targets `public`

The policy is `FOR ALL TO public USING (true) WITH CHECK (true)`. It is not exploitable today because migration 121 revoked every table privilege from `anon`/`authenticated`. It does depend entirely on those grants: a later `grant select` or `grant insert` would expose the table at once. Remediation:

```sql
drop policy if exists band_calibration_service_only on public.band_calibration;
create policy band_calibration_service_only on public.band_calibration
  for all to service_role using (true) with check (true);
```

### 4. `rls_auto_enable()` event trigger is not in the repo

The live database has an enabled event trigger that turns RLS on for new tables. Only a `REVOKE EXECUTE` on it appears in the repo (`migrations/ledger/20260620094315_*`). Remediation: capture its definition (`pg_get_functiondef('public.rls_auto_enable'::regproc)` plus the `CREATE EVENT TRIGGER` statement) in a migration so a rebuilt database keeps the safety net.

---

## Original audit 2026-10-28

Scope: `migrations/*.sql` (178 files), live Supabase project `MaxEdge Project` (read-only catalog query), `computeValues.js`, `lib/supabaseClient.js`.
Note: the task referenced `engine/computeValues.js`; the file lives at repo root `computeValues.js`.

## Summary

| # | Severity | Issue | Location |
|---|----------|-------|----------|
| 1 | Medium (repo drift) | 12 tables have no `ENABLE ROW LEVEL SECURITY` in any migration | see below |
| 2 | Low | Unchecked Supabase `{ error }` results in compute helpers | `computeValues.js:1066-1077`, `1148-1160` |

**No live exposure was found.** Every one of the 12 tables has RLS enabled and correct policies in the live database, and `anon` holds no INSERT/UPDATE/DELETE grant on any of them. The RLS state was applied out-of-band and is not reproducible from the repo.

## 1. Missing `ENABLE ROW LEVEL SECURITY` in migrations

Searched every `CREATE TABLE` across all migrations for a matching `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` (any later migration counted). No table is dropped or has RLS disabled. These have none:

| Table | Created in | Live RLS | Live policy |
|---|---|---|---|
| recommendations | 002_intelligence_platform.sql | on | tiered_read (SELECT anon/authenticated) |
| odds_snapshots | 002_intelligence_platform.sql | on | tiered_read (SELECT) |
| value_signals | 006_value_signals.sql | on | tiered_read + gating policies (SELECT) |
| performance_summary | 007_performance_summary.sql | on | anon_read (SELECT) |
| engine_plan | 014_engine_plan.sql | on | public read (SELECT) |
| posted_signals | 015_posted_signals.sql | on | service_role only |
| team_statistics | 027_team_and_referee_stats.sql | on | anon_read (SELECT) |
| referee_stats | 027_team_and_referee_stats.sql | on | anon_read (SELECT) |
| team_elo | 031_team_elo.sql | on | service_role only |
| inplay_baseline | 032_inplay_baseline.sql | on | service_role only |
| paper_models | 050_paper_trade_harness.sql | on | service_role only |
| mx_team_match | 051_paper_trade_writer.sql | on | service_role only |

Risk: policies exist in migrations for the first three, but a fresh environment rebuilt from `migrations/` (staging, branch DB, disaster recovery) would leave all 12 with RLS off. On Supabase that makes them readable and writable by `anon` through PostgREST by default.

Remediation: add an idempotent migration (e.g. `192_rls_backfill.sql`):

```sql
alter table public.recommendations      enable row level security;
alter table public.odds_snapshots       enable row level security;
alter table public.value_signals        enable row level security;
alter table public.performance_summary  enable row level security;
alter table public.engine_plan          enable row level security;
alter table public.posted_signals       enable row level security;
alter table public.team_statistics      enable row level security;
alter table public.referee_stats        enable row level security;
alter table public.team_elo             enable row level security;
alter table public.inplay_baseline      enable row level security;
alter table public.paper_models         enable row level security;
alter table public.mx_team_match        enable row level security;
```

Also capture the live policies for the 9 tables whose policies are not in the repo (all except recommendations, odds_snapshots, value_signals). Running `ENABLE` on an already-enabled table is a no-op, so this is safe to apply to production.

## 2. `ML_ENSEMBLE` / `Dixon-Coles` rows

These appear as `model_architecture` values (CHECK constraints in migrations 022, 023, 025, 028, 030, 032, 038, 039, 055) on `computed_values` and `value_signals`, and as methodology text elsewhere. Live check: both tables have RLS on, SELECT-only policies for `anon`/`authenticated`, and `anon` has no INSERT/UPDATE/DELETE privilege. Writes happen via the service-role client. **Pass**: public reads preserved, public writes blocked.

## 3. `computeValues.js` client guard

- Client creation is in `lib/supabaseClient.js`; it throws a clear error if `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` is missing (fail fast), and caches a singleton. `main()` loads it lazily and the call chain ends in `.catch(... process.exit(1))` (`computeValues.js` tail), so a failure produces a logged fatal exit rather than an unhandled rejection. Per-match errors are isolated via `Promise.allSettled` (`withPool`). **Pass.**
- Gap (Low): some helpers ignore the `{ error }` returned by supabase-js, so a dropped connection degrades silently rather than crashing:
  - `fetchStatsLookups` (lines ~1066, ~1074): on error `teamStats`/`data` is null, the maps come back empty, and the cycle proceeds with no team/referee stats.
  - `updateBetOfDay` (lines ~1149, ~1159): the reset of `is_bet_of_day` and the set of the new value are both unchecked; a failure between them leaves no bet of the day.

  Remediation: destructure `error` in each call and log it, or throw for the stats fetches so the cycle aborts instead of pricing without data (as `fetchMatchesForComputation` and `fetchEloLookup` already do).

## Not checked

Only the 12 tables above plus `computed_values`/`matches` were queried live. Tables that already have RLS statements in migrations were not re-verified against the live database.
