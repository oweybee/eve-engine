/**
 * engine.oddsschedule.test.js — which leagues The Odds API is polled for.
 * Run: node engine.oddsschedule.test.js
 */
'use strict';
const assert = require('assert');
const { TIERS, tierFor, leagueKeyIndex, planPolls } = require('./lib/oddsApiSchedule');
const { SPORT_KEYS } = require('./lib/oddsApi');
const { trackedLeagues } = require('./lib/trackedLeagues');

let passed = 0;
function test(n, f) {
  try { f(); passed++; console.log(`  ✓ ${n}`); }
  catch (e) { console.error(`  ✗ ${n}: ${e.message}`); process.exitCode = 1; }
}

const NOW = Date.parse('2026-12-12T10:00:00Z');
const H = 3_600_000;

test('tiers tighten towards kickoff and stop at the horizon', () => {
  assert.strictEqual(tierFor(1).key, 'closing');
  assert.strictEqual(tierFor(8).key, 'dayof');
  assert.strictEqual(tierFor(30).key, 'near');
  assert.strictEqual(tierFor(60).key, 'far');
  assert.strictEqual(tierFor(80), null, 'past the horizon is not polled');
  assert.strictEqual(tierFor(-1), null, 'a started game is not a pre-match poll');
  assert.strictEqual(tierFor(null), null);
  for (let i = 1; i < TIERS.length; i++) assert.ok(TIERS[i].everyMin >= TIERS[i - 1].everyMin);
});

test('a league with nothing inside the horizon is never polled', () => {
  const r = planPolls({ leagues: [['epl', 'soccer_epl']], soonest: new Map(), now: NOW });
  assert.strictEqual(r.due.length, 0);
  assert.strictEqual(r.idle, 1);
});

test('a league polled inside its interval waits; past it, it is due', () => {
  const leagues = [['epl', 'soccer_epl']];
  const soonest = new Map([['epl', NOW + 2 * H]]);          // closing tier, 30 min
  const recent = { soccer_epl: new Date(NOW - 10 * 60_000).toISOString() };
  const stale = { soccer_epl: new Date(NOW - 28 * 60_000).toISOString() };
  assert.strictEqual(planPolls({ leagues, soonest, lastPolled: recent, now: NOW }).due.length, 0);
  assert.strictEqual(planPolls({ leagues, soonest, lastPolled: stale, now: NOW }).due.length, 1,
    'slack lets a 34-minute cron still poll the closing tier every run');
});

test('a far-off league is not re-polled hourly', () => {
  const leagues = [['laliga', 'soccer_spain_la_liga']];
  const soonest = new Map([['laliga', NOW + 60 * H]]);      // far tier, 12h
  const lastPolled = { soccer_spain_la_liga: new Date(NOW - 3 * H).toISOString() };
  assert.strictEqual(planPolls({ leagues, soonest, lastPolled, now: NOW }).due.length, 0);
});

test('due leagues come soonest kickoff first, so a short day drops the far ones', () => {
  const leagues = [['laliga', 'a'], ['epl', 'b'], ['mls', 'c']];
  const soonest = new Map([['laliga', NOW + 50 * H], ['epl', NOW + 1 * H], ['mls', NOW + 20 * H]]);
  const r = planPolls({ leagues, soonest, now: NOW });
  assert.deepStrictEqual(r.due.map(d => d.corpusKey), ['epl', 'mls', 'laliga']);
});

test('an unreadable last-poll time is treated as never polled', () => {
  const r = planPolls({ leagues: [['epl', 'x']], soonest: new Map([['epl', NOW + H]]),
                        lastPolled: { x: 'not a date' }, now: NOW });
  assert.strictEqual(r.due.length, 1);
});

test('every priced sport key can find its league in our table', () => {
  const idx = leagueKeyIndex(trackedLeagues());
  const tracked = new Set(trackedLeagues().map(l => `${l.name}|${l.country}`));
  for (const e of SPORT_KEYS) {
    if (!e.sportKey) continue;
    const lk = idx.get(e.corpusKey);
    assert.ok(lk, `${e.corpusKey} has no league mapping, so it would never be polled`);
    assert.ok(tracked.has(lk), `${e.corpusKey} maps to ${lk}, which is not a tracked league`);
  }
});

console.log(`\nodds schedule tests: ${passed} passed${process.exitCode ? ' (with failures)' : ''}`);
