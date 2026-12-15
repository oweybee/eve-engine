---
name: verify
description: Check an eve-engine change works before saying it does. Use after changing any script, lib/ module, migration or workflow — anything that writes rows, posts to X/Discord, or decides a price, score or rung.
---

# Verify an eve-engine change

The engine has no screen, so "verify" means three things: the tests, a dry run
that does everything but write or post, and a read of the database afterwards.
`feature-map.md` beside this file maps each job to its script, its schedule,
what it writes and the test that covers it.

## 1. Tests (always)

```bash
npm ci          # once
npm test        # every engine.*.test.js, ~2 minutes, no network
node engine.<name>.test.js   # just the one you changed while iterating
```

- A new test file must also be added to the `test` script in package.json.
  `engine.suite.test.js` fails if a file is missing from it, and fails on any
  case written after a `process.exit()` (those never ran).
- `engine.workflows.test.js` checks the workflow files; run it after editing
  `.github/workflows/`.
- When you fix a bug, add the case that would have caught it. When an agent is
  corrected twice for the same thing, turn it into a test, not a sentence.

## 2. Dry run (anything that posts or writes)

These read the real database and print what they would do, without writing or
posting. They need `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`; they are not
set in the agent container, so if they are absent say so rather than skipping
silently.

```bash
npm run post-to-x:dry
npm run post-to-x-channel:dry
npm run post-to-discord:dry
DRY_RUN=1 node <script>.js    # also supported by ingestOdds, planDay,
                              # captureBaseline, computeElo,
                              # computeEloForecasts, fitLeagueStrength,
                              # settleFollows, ingestLiveOdds
```

Never run a poster without `DRY_RUN=1` from an agent. It posts to the live X
account and Discord.

## 3. Read the result

After a change reaches production, check the rows it should have written with
the Supabase connector (`execute_sql`, read-only queries). Two read-only health
scripts already exist:

- `node verifyIntegrity.js` asserts the maths invariants (probabilities in
  range, EV matches odds, no implausible edges, value flags consistent). It
  never writes.
- `node reportStatus.js` reports API usage against the daily quota.

## 4. Migrations

Rehearse a migration as the whole file with `commit` replaced by `rollback`,
then apply. Read the table after, not the migration: the database is what is
true. eve-frontend reads these tables, so check its CLAUDE.md for anything
that depends on a column you change.

## What this cannot check

API-Football, The Odds API and Betfair are not reachable from the agent
container, and no production secrets are set there. Tests run against recorded
shapes. Say what ran and what did not, and hand the live check to Owen.
