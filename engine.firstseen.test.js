/**
 * engine.firstseen.test.js — pick_first_seen (migration 205).
 * Run: node engine.firstseen.test.js
 *
 * A leg is recorded the first time it rates WATCH or better, scored exactly as
 * insertValueSignals scores it. Owner, 11 Dec 2026: a WATCH on the board had no
 * flag time because it failed the publication gate.
 */
'use strict';
const assert = require('assert');
const { firstSeenRows, recordFirstSeen } = require('./computeValues');
const { scoreSignal } = require('./lib/maxedge');
const { rungFor } = require('./lib/signalTier');

let passed = 0;
function test(n, f) {
  return Promise.resolve().then(f)
    .then(() => { passed++; console.log(`  ✓ ${n}`); })
    .catch((e) => { console.error(`  ✗ ${n}: ${e.message}`); process.exitCode = 1; });
}

const row = (o = {}) => ({
  match_id: 'm1', model_architecture: 'MARKET_ANCHORED',
  best_home_odds: 2.0, home_edge: -0.02,
  best_draw_odds: 3.75, draw_edge: 0.051,
  best_away_odds: 4.2, away_edge: 0.0,
  _mktDevig: { home: 0.49, draw: 0.26, away: 0.23 },
  ...o,
});

const rungOf = (odds, edge, p) => rungFor({ odds, edge, mxs: scoreSignal({ detected_odds: odds, detected_edge: edge, market_prob: p, model_architecture: 'MARKET_ANCHORED' }).mxs });

(async () => {
  await test('records a leg the shared ladder rates WATCH or better, and only those', () => {
    const want = ['home', 'draw', 'away'].filter((o) => {
      const r = row()
      return ['WATCH', 'EDGE', 'PRIME'].includes(rungOf(r[`best_${o}_odds`], r[`${o}_edge`], r._mktDevig[o]))
    })
    assert.ok(want.includes('draw'), 'the 3.75 draw at +5.1% is the reported WATCH')
    const got = firstSeenRows([row()]).map((r) => r.outcome)
    assert.deepStrictEqual(got, want)
  });

  await test('stores no rung and no price', () => {
    for (const r of firstSeenRows([row()])) {
      assert.deepStrictEqual(Object.keys(r).sort(), ['market', 'market_line', 'match_id', 'outcome'])
    }
  });

  await test('a leg with no de-vigged market side is not scored, so not recorded', () => {
    assert.deepStrictEqual(firstSeenRows([row({ _mktDevig: null })]), [])
  });

  await test('a null edge is skipped, never read as zero', () => {
    const got = firstSeenRows([row({ draw_edge: null })]).map((r) => r.outcome)
    assert.ok(!got.includes('draw'))
  });

  await test('the write never throws and never overwrites', async () => {
    let sent = null
    const ok = { from: () => ({ upsert: async (rows, opts) => { sent = opts; return { error: null } } }) }
    assert.ok(await recordFirstSeen(ok, [row()]) >= 1)
    assert.strictEqual(sent.ignoreDuplicates, true)
    assert.strictEqual(sent.onConflict, 'match_id,market,market_line,outcome')
    const bad = { from: () => ({ upsert: async () => { throw new Error('down') } }) }
    assert.strictEqual(await recordFirstSeen(bad, [row()]), 0)
  });

  console.log(`\n  ${passed} passed`);
})();
