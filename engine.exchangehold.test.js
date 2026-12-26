'use strict';

/**
 * engine.exchangehold.test.js: the exchange hold (migration 210).
 * Zero deps, no DB / network.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { exchangeFair, EXCHANGES } = require('./lib/exchangeHold');
const { computeMatch, recordHolds, firstSeenRows } = require('./computeValues');

let passed = 0, failed = 0;
const queue = [];
const test = (label, fn) => queue.push([label, fn]);

const min = m => new Date(Date.now() - m * 60_000).toISOString();
const KO = new Date(Date.now() + 5 * 3_600_000).toISOString();
const row = (bookmaker, h, d, a, ago) =>
  ({ bookmaker, market: 'h2h', market_line: null, home_odds: h, draw_odds: d, away_odds: a, fetched_at: min(ago) });
const rungOf = (r, o) => {
  const f = firstSeenRows([r]).find(x => x.outcome === o);
  return f ? 'WATCH or better' : 'below WATCH';
};

// 26 Dec 2026, MK Dons v Leyton Orient at 10:04: the real prices.
const mkDons = ({ pinAgo = 224, exAgo = 1, ex = [1.86, 4.2, 4.3] } = {}) => ({
  id: 'mk', kickoff_at: KO, odds: [
    row('pinnacle', 1.67, 4.29, 4.82, pinAgo), row('coral', 1.83, 3.9, 4, 1), row('unibet_uk', 1.8, 3.9, 4, 1),
    row('bet365', 1.65, 3.9, 4.75, pinAgo), row('betfair_sb_uk', 1.67, 4.1, 4.75, pinAgo),
    row('skybet', 1.75, 4, 4, 1), row('paddypower', 1.75, 3.8, 4, 1), row('betway', 1.77, 3.8, 4, 1),
    ...EXCHANGES.map(b => row(b, ...ex, exAgo)),
  ],
});

test('MK Dons 1.83: PRIME against a late Pinnacle, held against the exchanges', () => {
  const without = computeMatch({ ...mkDons(), odds: mkDons().odds.filter(r => !EXCHANGES.includes(r.bookmaker)) }).row;
  assert.ok(without.home_value, 'it is a pick when nobody contradicts Pinnacle');
  assert.ok(without.home_edge > 0.05);

  const { row: r } = computeMatch(mkDons());
  assert.strictEqual(r.home_value, false);
  assert.ok(r.home_edge < 0, `edge ${r.home_edge}`);
  assert.strictEqual(rungOf(r, 'home'), 'below WATCH');
  assert.strictEqual(r._holds.length, 1);
  assert.strictEqual(r._holds[0].rung, 'PRIME');
  assert.strictEqual(r._holds[0].bookmaker, 'coral');
});

test('Tranmere 2.20: held too', () => {
  const { row: r } = computeMatch({ id: 't', kickoff_at: KO, odds: [
    row('pinnacle', 2.02, 3.57, 3.67, 78), row('betfair_sb_uk', 2.2, 3.4, 3.4, 1),
    ...['coral', 'skybet', 'bet365', 'betway', 'unibet_uk'].map(b => row(b, 2.1, 3.4, 3.3, 1)),
    row('smarkets', 2.28, 3.6, 3.25, 1), row('betfair_ex_uk', 2.28, 3.6, 3.35, 1), row('matchbook', 2.3, 3.6, 3.35, 1)] });
  assert.strictEqual(r.home_value, false);
  assert.strictEqual(r._holds.length, 1);
});

test('the held row still multiplies out: edge = price / fair - 1', () => {
  const { row: r } = computeMatch(mkDons());
  assert.ok(Math.abs(r.best_home_odds / Number(r.fair_home_odds) - 1 - r.home_edge) < 1e-4);
  assert.strictEqual(r.best_home_odds, 1.83, 'the price a reader sees is untouched');
});

test('exchanges that agree there is value hold nothing', () => {
  const { row: r } = computeMatch(mkDons({ ex: [1.74, 4.3, 5.0] }));
  assert.strictEqual(r.home_value, true);
  assert.deepStrictEqual(r._holds, []);
});

test('Pinnacle moved after the exchanges: Pinnacle is the newer price, so no hold', () => {
  const { row: r } = computeMatch(mkDons({ pinAgo: 1, exAgo: 30 }));
  assert.strictEqual(r.home_value, true);
});

test('an exchange can take a pick away and can never make one', () => {
  // Exchanges far shorter than Pinnacle would call every home price value.
  const { row: r } = computeMatch({ ...mkDons({ ex: [1.3, 6, 12] }), odds: mkDons({ ex: [1.3, 6, 12] }).odds
    .map(o => (o.bookmaker === 'coral' ? { ...o, home_odds: 1.7 } : ['unibet_uk', 'skybet', 'paddypower', 'betway'].includes(o.bookmaker) ? { ...o, home_odds: 1.68 } : o)) });
  assert.strictEqual(r.home_value, false);
  assert.ok(r.home_edge < 0.05);
  assert.strictEqual(r.best_home_book, 'coral');
});

const when = { now: Date.now(), kickoffAt: KO, pinnacleMovedAt: min(100) };
const q = (bookmaker, h, d, a, ago = 1) => ({ bookmaker, prices: { home: h, draw: d, away: a }, seenAt: min(ago) });
const LEGS = ['home', 'draw', 'away'];

test('one exchange is not enough; nor is one nobody is trading', () => {
  assert.strictEqual(exchangeFair([q('smarkets', 1.86, 4.2, 4.3)], LEGS, when), null);
  assert.strictEqual(exchangeFair([q('smarkets', 1.86, 4.2, 4.3), q('matchbook', 1.6, 3, 3)], LEGS, when), null);
  assert.strictEqual(exchangeFair([q('smarkets', 1.86, 4.2, 4.3), q('coral', 1.86, 4.2, 4.3)], LEGS, when), null);
  assert.ok(exchangeFair([q('smarkets', 1.86, 4.2, 4.3), q('matchbook', 1.86, 4.2, 4.3)], LEGS, when));
});

test('older than six hours, or after kickoff, it says nothing', () => {
  const two = ago => [q('smarkets', 1.86, 4.2, 4.3, ago), q('matchbook', 1.86, 4.2, 4.3, ago)];
  assert.strictEqual(exchangeFair(two(361), LEGS, { ...when, pinnacleMovedAt: min(500) }), null);
  assert.ok(exchangeFair(two(200), LEGS, { ...when, pinnacleMovedAt: min(500) }), 'it does not lapse between two reads');
  assert.strictEqual(exchangeFair(two(1), LEGS, { ...when, kickoffAt: min(10) }), null);
});

test('holds are saved without the writer being able to fail the run', async () => {
  const r = computeMatch(mkDons()).row;
  let saved;
  const db = err => ({ from: t => ({ upsert: async v => { saved = [t, v]; return { error: err }; } }) });
  assert.strictEqual(await recordHolds(db(null), [r]), 1);
  assert.strictEqual(saved[0], 'pick_holds');
  assert.deepStrictEqual(Object.keys(saved[1][0]).sort(), ['bookmaker', 'exchange_prob', 'last_held_at', 'market', 'market_line', 'match_id', 'outcome', 'pinnacle_edge', 'price', 'rung']);
  await recordHolds(db({ message: 'no table yet' }), [r]);
  await recordHolds({ from: () => { throw new Error('down'); } }, [r]);
});

test('the SQL twin uses the same exchanges and limits', () => {
  const sql = fs.readFileSync(path.join(__dirname, 'migrations', '210_exchange_hold_and_pinnacle_trial.sql'), 'utf8');
  const h = require('./lib/exchangeHold');
  assert.ok(sql.includes(`array[${EXCHANGES.map(e => `'${e}'`).join(', ')}]`));
  assert.ok(sql.includes(`<= ${h.MAX_OVERROUND}`));
  assert.ok(sql.includes(`interval '${h.MAX_AGE_MS / 3_600_000} hours'`));
  assert.ok(sql.includes(`when n < ${h.MIN_EXCHANGES} then null`));
});

test('trial: Pinnacle only, with the time the feed says it changed', () => {
  const { parseTrial } = require('./ingestOddsApi');
  const mk = [{ key: 'h2h', last_update: 'U1', outcomes: [{ name: 'A', price: 2 }, { name: 'B', price: 4 }, { name: 'Draw', price: 3.5 }] }];
  const rows = parseTrial({ home_team: 'A', away_team: 'B', bookmakers: [{ key: 'pinnacle', last_update: 'U0', markets: mk }, { key: 'coral', markets: mk }] }, 'm');
  assert.strictEqual(rows.length, 1);
  assert.deepStrictEqual([rows[0].match_id, rows[0].home_odds, rows[0].feed_updated_at, 'bookmaker' in rows[0]], ['m', 2, 'U1', false]);
});

(async () => {
  console.log('\nExchange hold');
  for (const [label, fn] of queue) {
    try { await fn(); console.log(`  ✓ ${label}`); passed++; }
    catch (err) { console.error(`  ✗ ${label}\n    ${err.message}`); failed++; }
  }
  console.log(`\nexchange hold tests: ${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
})();
