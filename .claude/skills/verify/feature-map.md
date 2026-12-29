# eve-engine feature map

The MaxEdge engine: GitHub Actions jobs that ingest fixtures and prices, compute
values and scores, settle results and post to X and Discord. The site that
reads all of this is eve-frontend.
**Update this file in the same change when you add a job, script or table.**

## Jobs

Schedule is the cron in the workflow file. `engine` has no cron on purpose: a
Supabase pg_cron job POSTs a `workflow_dispatch` every 5 minutes (see the note
in `engine.yml`). A cron written here is a request, not a promise: GitHub
delivered the 15-minute engine schedule at a median of 34 minutes when it was
measured.

| Workflow | Schedule (UTC) | Scripts it runs |
| --- | --- | --- |
| `apifootball-catalogue` | dispatch only | `scripts/apiFootballCatalogue.js` |
| `backfill-crests` | dispatch only | `backfillTeamCrests.js` |
| `backfill-fixtures` | 30 4 1 * * | `backfillSeasonFixtures.js` |
| `backfill-match-stats` | 20 3 * * * | `backfillMatchStats.js` |
| `backfill-player-stats` | 40 3 * * * · 40 22 * * * | `backfillPlayerStats.js` |
| `backtest-confidence` | dispatch only | `scripts/backtestConfidence.js` |
| `backtest-winprob` | dispatch only | — |
| `capture-closing-lines` | 8/15 * * * * | `captureClosingLines.js` `attachMissingClosingLines.js` `captureIndependentLines.js` |
| `disagreement-refit` | dispatch only | `scripts/refreshDisagreement.js` |
| `discord-roles` | */10 * * * * | `syncDiscordRoles.js` |
| `elo-forecasts` | 10 5 * * * · 40 15 * * * | `computeEloForecasts.js` |
| `elo-scale-health` | 47 6 * * * | `scripts/eloScaleHealthCheck.js` |
| `engine` | pg_cron POST, every 5 min | `captureBaseline.js` `captureSnapshot.js` `computeElo.js` `computeValues.js` `fetchMatchDetails.js` `fetchResults.js` `fetchTeamStats.js` `ingestOdds.js` `ingestOddsApi.js` `paperTradeExchange.js` `paperTradeTotals.js` `planDay.js` `recordAccas.js` `settleFollows.js` `verifyIntegrity.js` |
| `fit-league-strength` | dispatch only | `fitLeagueStrength.js` |
| `hit-zone` | 19 7 * * * | `scripts/inplayHitZone.js` |
| `ingest-match-results` | 20 6,23 * * * · 20 17 * * 1 | `ingestMatchResults.js` |
| `injuries` | 23 */3 * * * | `fetchInjuries.js` |
| `inplay-flags` | */15 * * * * | `postInplayFlags.js` (waits 5 min after a goal: `lib/inplayFlags.settled`, card `lib/flagCard`, past results `lib/flagHistory`, names and dashes `lib/flagText`, full-time follow-up `lib/flagResult` + `lib/flagResultCard`, nightly picture `lib/flagNightCard` (X takes turns by UK date: `nightVariant`); tests `engine.inplayflags.test.js` `engine.flagresult.test.js`) |
| `lineups` | */5 * * * * | `fetchLineups.js` |
| `match-events` | 7,37 * * * * | `fetchMatchEvents.js` |
| `plan-day` | 0 5 * * * | `planDay.js` |
| `post-to-discord` | dispatch only | `postToDiscord.js` |
| `post-to-x` | 17 9 * * * · 17 12 * * * · 43 16 * * * | `postToXChannel.js` |
| `report-status` | dispatch only | `reportStatus.js` |
| `run-inplay` | 2-59/5 * * * * | `runInplayLoop.js` |
| `scale-health-check` | 23 * * * * | `scripts/scaleHealthCheck.js` |
| `scrape-external` | dispatch only | — |
| `site-monitors` | 41 * * * * · 17 */6 * * * | `scripts/monitors/deploy-freshness.js` `scripts/monitors/homepage-alive.js` |
| `standings` | 40 5 * * * · 10 16 * * * | `fetchStandings.js` |
| `telemetry` | 3 8 * * * | `scripts/dailyTelemetry.js` |
| `test` | dispatch only | — |
| `train-models` | 0 3 * * 1 | — |
| `train-supermodels` | 0 4 * * 1 | — |

## The main pipeline (`engine.yml`)

1. `planDay.js`: today + 3 days of fixtures into the plan (idempotent).
2. `ingestOdds.js` / `ingestOddsApi.js`: prices into `odds`, gated by the plan.
   `ingestOddsApi.js` also buys per-match goals totals, BTTS, draw no bet, double chance, corners and cards inside 24h of kickoff (`lib/oddsApiEvents.js`, tests in `engine.oddsapi.test.js`): totals and BTTS into `odds`, the rest into `odds_extra` via `ingest_fixture_odds_extra()`. Each fixture is asked at 24h, 6h and once inside 3h. Only h2h,totals may go to the bulk endpoint (`bulkMarkets()`).
3. `computeValues.js`: fair lines, edges, scores into `computed_values` and `value_signals`.
4. `captureBaseline.js`, `captureSnapshot.js`: pre-match baselines and price history.
5. `fetchMatchDetails.js`, `fetchTeamStats.js`, `fetchResults.js`: details, stats, settlement.
6. `verifyIntegrity.js`: the maths smoke alarm (never writes, never fails the run).

## Where the rules live

| Concern | Module | Test |
| --- | --- | --- |
| De-vig (Shin) | `lib/devig.js` | `engine.devig.test.js` |
| Score and rung (MES, f(edge)) | `lib/maxedge.js` | `engine.maxedge.test.js` |
| Eligibility box | `lib/signalTier.js` | `engine.signaltier.test.js` |
| Hold a PRIME or EDGE the exchanges reject | `lib/exchangeHold.js`, migration 210 | `engine.exchangehold.test.js` |
| UK exchange price test (paper only) | `lib/exchangePaper.js` | `engine.exchangepaper.test.js` |
| Market-anchored gate | `lib/marketAnchor.js` | `engine.marketanchor.test.js` |
| Data-quality gate (price age, books) | `lib/dataQuality.js` | `engine.dataquality.test.js` |
| Price history cadence (fixtures over 72h out: one snapshot cycle per 6h) | `captureSnapshot.js` `thinSnapshot` | `engine.capturesnapshot.test.js` |
| Closing lines | `captureClosingLines.js` | `engine.closinglines.test.js` |
| Signal inserts | `computeValues.js` | `engine.insertsignals.test.js` |
| X and Discord posts | `postToXChannel.js`, `postToDiscord.js` | `engine.xpost.test.js`, `engine.discord.test.js` |
| Workflow files | `.github/workflows/` | `engine.workflows.test.js` |
| The suite itself | `package.json` test script | `engine.suite.test.js` |

eve-frontend mirrors several of these (σ, cutoffs, the eligibility box) in its
own `lib/`. A change to one side needs the other side checked; its CLAUDE.md
records where.

## Checks that exist

| Command | What it proves | Needs secrets |
| --- | --- | --- |
| `npm test` | every engine test, offline | no |
| `npm run post-to-x:dry` etc. | what would be posted | yes |
| `node verifyIntegrity.js` | maths invariants over live rows | yes |
| `node reportStatus.js` | API quota use | yes |
| `site-monitors` workflow | maxedge.live renders rows and is fresh | no (runs on GitHub) |
