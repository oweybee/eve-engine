'use strict';

/**
 * engine.exchangepaper.test.js: the UK exchange price test (migration 209).
 * Zero deps, no DB / network.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const x = require('./lib/exchangePaper');
const w = require('./paperTradeExchange');
const ma = require('./lib/marketAnchor');
const { rungFor } = require('./lib/signalTier');

let passed = 0, failed = 0;
const queue = [];
const test = (label, fn) => queue.push([label, fn]);

const AT = '2026-12-27T11:00:00.000Z';
const NOW = Date.parse('2026-12-27T11:05:00Z');
const q = (bookmaker, h, d, a, extra = {}) => ({
  match_id: 'm1', bookmaker, market: 'h2h', market_line: null,
  home_odds: h, draw_odds: d, away_odds: a, confirmed_at: AT, price_since: AT, ...extra,
});
const UK = ['bet365', 'skybet', 'coral', 'betway', 'unibet_uk', 'williamhill'];
// Pinnacle 2.00 / 3.60 / 4.00 makes home about 48%. UK books sit under that.
const base = (exchange = q('smarkets', 2.24, 3.5, 3.6)) => [
  q('pinnacle', 2.00, 3.60, 4.00), ...UK.map(b => q(b, 1.95, 3.4, 3.7)), exchange,
];

test('commission comes off the winnings only', () => {
  assert.strictEqual(x.netPrice(3.0, 'betfair_ex_uk'), 2.9);
  assert.strictEqual(x.netPrice(2.0, 'smarkets'), 1.98);
  assert.strictEqual(x.netPrice(2.0, 'bet365'), null, 'a bookmaker is not an exchange');
  assert.strictEqual(x.netPrice(null, 'smarkets'), null);
});

test('exchanges still cannot set a live price', () => {
  for (const b of x.EXCHANGES) {
    assert.ok(ma.EXCLUDED_BOOKS.includes(b), b);
    assert.ok(!ma.TAKEABLE_BOOKS.includes(b), b);
  }
});

test('a backed home price is logged after commission, with the board rung', () => {
  const hits = x.evaluateFixture(base());
  assert.strictEqual(hits.length, 1);
  const h = hits[0];
  assert.strictEqual(h.selection, 'home');
  assert.strictEqual(h.exchange, 'smarkets');
  assert.strictEqual(h.price_gross, 2.24);
  assert.strictEqual(h.price_net, 2.2152);
  const fair = ma.fairFromAnchor({ home: 2, draw: 3.6, away: 4 }, ['home', 'draw', 'away']).fair.home;
  assert.ok(Math.abs(h.edge - (fair * 2.2152 - 1)) < 1e-6);
  assert.strictEqual(h.rung, rungFor({ odds: h.price_net, edge: h.edge, mxs: h.mxs }));
  assert.ok(['PRIME', 'EDGE'].includes(h.rung));
  assert.strictEqual(h.best_uk_price, 1.95);
  assert.strictEqual(h.anchor_changed_at, AT, 'how old the Pinnacle price is travels with the entry');
});

test('commission can take a price out of range', () => {
  // About 5.4% above fair before commission, under 5% after Betfair's 5%.
  const gross = 2.18;
  assert.strictEqual(x.evaluateFixture(base(q('betfair_ex_uk', gross, 3.5, 3.6))).length, 0);
});

test('a price 10% or more above fair is not a pick', () => {
  assert.strictEqual(x.evaluateFixture(base(q('smarkets', 2.5, 3.5, 3.6))).length, 0);
});

test('the best exchange is chosen after commission, not before', () => {
  const rows = [...base(q('smarkets', 2.24, 3.5, 3.6)), q('betfair_ex_uk', 2.26, 3.5, 3.6)];
  assert.strictEqual(x.evaluateFixture(rows)[0].exchange, 'smarkets');
});

test('no Pinnacle, or fewer than six bettable books, means no entry', () => {
  assert.strictEqual(x.evaluateFixture(base().filter(r => r.bookmaker !== 'pinnacle')).length, 0);
  assert.strictEqual(x.evaluateFixture(base().filter(r => r.bookmaker !== 'coral')).length, 0);
});

test('a generous UK or non-UK book is never logged', () => {
  const rows = base(q('smarkets', 1.9, 3.3, 3.5));
  assert.strictEqual(x.evaluateFixture([...rows, q('betfred_uk', 2.2, 3.4, 3.6), q('betano', 2.2, 3.4, 3.6)]).length, 0);
});

test('totals: half-goal lines only, over in home_odds', () => {
  const t = (b, o, u, line = 2.5) => q(b, o, null, u, { market: 'totals', market_line: line });
  const rows = [t('pinnacle', 1.95, 1.95), t('bet365', 1.9, 1.9), t('skybet', 1.9, 1.9), t('matchbook', 2.14, 1.85)];
  const [h] = x.evaluateFixture(rows);
  assert.strictEqual(h.selection, 'over');
  assert.strictEqual(h.market_line, 2.5);
  assert.strictEqual(x.evaluateFixture(rows.map(r => ({ ...r, market_line: 3 }))).length, 0);
});

test('limits: read from bet_limit, exchanges only, never invented', () => {
  const ev = { home_team: 'Arsenal', away_team: 'Chelsea', bookmakers: [
    { key: 'smarkets', markets: [
      { key: 'h2h', outcomes: [{ name: 'Arsenal', price: 2.24, bet_limit: 120.5 }, { name: 'Chelsea', price: 3.6 }, { name: 'Draw', price: 3.5, bet_limit: 0 }] },
      { key: 'h2h_lay', outcomes: [{ name: 'Arsenal', price: 2.3, bet_limit: 999 }] }] },
    { key: 'matchbook', markets: [{ key: 'totals', outcomes: [{ name: 'Over', point: 2.5, price: 2.1, bet_limit: 40 }, { name: 'Over', point: 3, price: 2.9, bet_limit: 40 }] }] },
    { key: 'bet365', markets: [{ key: 'h2h', outcomes: [{ name: 'Arsenal', price: 1.95, bet_limit: 500 }] }] },
  ] };
  assert.deepStrictEqual(x.parseExchangeLimits(ev, AT).map(r => [r.bookmaker, r.market, r.market_line, r.selection, r.stake_available]), [
    ['smarkets', 'h2h', null, 'home', 120.5], ['smarkets', 'h2h', null, 'draw', 0], ['matchbook', 'totals', 2.5, 'over', 40],
  ]);
});

test('stake counts only at the same price and moment', () => {
  const [h] = x.evaluateFixture(base());
  const l = { bookmaker: 'smarkets', market: 'h2h', market_line: null, selection: 'home', price: 2.24, stake_available: 80, seen_at: AT };
  assert.strictEqual(x.stakeFor(h, [l]), 80);
  assert.strictEqual(x.stakeFor(h, [{ ...l, price: 2.2 }]), null);
  assert.strictEqual(x.stakeFor(h, [{ ...l, seen_at: '2026-12-27T09:00:00Z' }]), null);
  assert.strictEqual(x.stakeFor(h, []), null, 'unknown is not zero and not enough');
});

test('held on the next check needs a later quote', () => {
  const e = { selection: 'home', price_gross: '2.24', quoted_at: AT };
  assert.strictEqual(x.heldOnNextCheck(e, q('smarkets', 2.24, 3.5, 3.6)), null);
  const later = { confirmed_at: '2026-12-27T12:00:00Z' };
  assert.strictEqual(x.heldOnNextCheck(e, q('smarkets', 2.24, 3.5, 3.6, later)), true);
  assert.strictEqual(x.heldOnNextCheck(e, q('smarkets', 2.2, 3.5, 3.6, later)), false);
  assert.strictEqual(x.heldOnNextCheck(e, undefined), null);
});

test('settling: every selection, and an unknown score settles nothing', () => {
  const s = (selection, h, a, market_line = null) => x.settle({ selection, market_line, price_net: '2.2152' }, h, a);
  assert.deepStrictEqual(s('home', 2, 1), { result: 'win', pl_units: 1.2152 });
  assert.deepStrictEqual(s('away', 2, 1), { result: 'loss', pl_units: -1 });
  assert.strictEqual(s('draw', 1, 1).result, 'win');
  assert.strictEqual(s('over', 2, 1, 2.5).result, 'win');
  assert.strictEqual(s('under', 2, 1, 2.5).result, 'loss');
  assert.strictEqual(s('home', null, null), null);
});

test('closing value is measured on the after-commission price', () => {
  assert.strictEqual(x.noVigClv(2.2, 2.0), 0.0953);
  assert.strictEqual(x.noVigClv(2.2, null), null);
});

test('price age limits come from the shared policy', () => {
  const policy = [{ max_hours_to_ko: 24, max_price_age: '03:00:00' }, { max_hours_to_ko: 3, max_price_age: '00:15:00' }];
  assert.strictEqual(w.maxAgeMs(policy, 2), 15 * 60_000);
  assert.strictEqual(w.maxAgeMs(policy, 20), 3 * 3_600_000);
});

test('a missing table reads as not started, any other fault is thrown', () => {
  assert.ok(w.tableMissing({ message: "exchange[held]: Could not find the table 'public.exchange_paper_trades' in the schema cache" }));
  assert.ok(!w.tableMissing({ message: 'odds_latest: timeout' }));
});

// ── The writer, against an in-memory database ───────────────────────────────
function fakeDb(tables, { frozen = () => false } = {}) {
  const writes = [];
  const from = name => {
    let rows = [...(tables[name] ?? [])];
    let op = null;
    const b = {
      select: () => b, order: () => b, or: () => b, is: (c, v) => { rows = rows.filter(r => (r[c] ?? null) === v); return b; },
      in: (c, v) => { rows = rows.filter(r => v.includes(r[c])); return b; },
      eq: (c, v) => { if (op) op.where = [c, v]; else rows = rows.filter(r => r[c] === v); return b; },
      gt: (c, v) => { rows = rows.filter(r => r[c] > v); return b; },
      lt: (c, v) => { rows = rows.filter(r => r[c] < v); return b; },
      range: (a, z) => { rows = rows.slice(a, z + 1); return b; },
      upsert: v => { op = { name, kind: 'upsert', v }; writes.push(op); rows = [{ id: 'new' }]; return b; },
      update: v => { op = { name, kind: 'update', v }; writes.push(op); return b; },
      then: (ok, no) => Promise.resolve({ data: rows, error: null }).then(ok, no),
    };
    return b;
  };
  return { writes, from, rpc: async (fn, a) => ({ data: frozen(a), error: null }) };
}
const live = () => ({
  matches: [{ id: 'm1', status: 'scheduled', kickoff_at: '2026-12-27T17:00:00.000Z' }],
  price_freshness_policy: [{ max_hours_to_ko: 3, max_price_age: '00:15:00' }, { max_hours_to_ko: 24, max_price_age: '03:00:00' }],
  odds_latest: base(),
  exchange_limits: [{ match_id: 'm1', bookmaker: 'smarkets', market: 'h2h', market_line: null, selection: 'home', price: 2.24, stake_available: 75, seen_at: AT }],
  exchange_paper_trades: [],
});

test('writer: logs the entry once, to its own table, with the stake', async () => {
  const db = fakeDb(live());
  const t = await w.logEntries(db, NOW);
  assert.strictEqual(t.inserted, 1);
  assert.strictEqual(db.writes.length, 1);
  assert.strictEqual(db.writes[0].name, 'exchange_paper_trades');
  assert.strictEqual(db.writes[0].v.stake_available, 75);
  assert.ok(!('exchange_row' in db.writes[0].v) && !('anchor_row' in db.writes[0].v));

  const again = { ...live(), exchange_paper_trades: [{ match_id: 'm1', market: 'h2h', market_line: null, selection: 'home' }] };
  const db2 = fakeDb(again);
  assert.strictEqual((await w.logEntries(db2, NOW)).already, 1);
  assert.strictEqual(db2.writes.length, 0);
});

test('writer: a frozen or out-of-date quote is not an entry', async () => {
  const a = fakeDb(live(), { frozen: p => p.p_book === 'smarkets' });
  assert.strictEqual((await w.logEntries(a, NOW)).frozen, 1);
  assert.strictEqual(a.writes.length, 0);
  const old = live();
  old.odds_latest = base(q('smarkets', 2.24, 3.5, 3.6, { confirmed_at: '2026-12-27T06:00:00Z' }));
  assert.strictEqual((await w.logEntries(fakeDb(old), NOW)).hits, 0);
});

const later = Date.parse('2026-12-28T09:00:00Z');
const entry = over => ({ id: 'e1', match_id: 'm1', kickoff_at: '2026-12-27T17:00:00Z', market: 'h2h', market_line: null, selection: 'home', price_net: 2.2, result: 'pending', ...over });
const done = over => ({ id: 'm1', status: 'completed', kickoff_at: '2026-12-27T17:00:00Z', goals_home: 1, goals_away: 0, ...over });

test('writer: settles against the independent close', async () => {
  const db = fakeDb({ exchange_paper_trades: [entry()], matches: [done()],
    closing_lines_independent_valid: [{ id: 1, match_id: 'm1', market: 'h2h', market_line: null, selection: 'home', no_vig_odds: 2.0 }] });
  assert.strictEqual((await w.settleEntries(db, later)).settled, 1);
  const { v } = db.writes[0];
  assert.deepStrictEqual([v.result, v.pl_units, v.no_vig_clv], ['win', 1.2, 0.0953]);
  assert.ok(v.settled_at);
});

test('writer: a settled entry waiting for its close is not restamped', async () => {
  const db = fakeDb({ exchange_paper_trades: [entry({ result: 'win' })], matches: [done()] });
  assert.strictEqual((await w.settleEntries(db, later)).settled, 0);
  assert.strictEqual(db.writes.length, 0);
});

test('writer: a match moved by more than a day is void', async () => {
  const db = fakeDb({ exchange_paper_trades: [entry()], matches: [done({ status: 'scheduled', kickoff_at: '2027-01-10T15:00:00Z', goals_home: null, goals_away: null })] });
  assert.strictEqual((await w.settleEntries(db, later)).voided, 1);
  assert.strictEqual(db.writes[0].v.result, 'void');
});

test('the test cannot reach a public table', () => {
  const src = fs.readFileSync(path.join(__dirname, 'paperTradeExchange.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const t of ['value_signals', 'computed_values', "'paper_trades'", 'insert_paper_trade', 'discord', 'telegram']) {
    assert.ok(!src.includes(t), t);
  }
});

(async () => {
  console.log('\nUK exchange price test');
  for (const [label, fn] of queue) {
    try { await fn(); console.log(`  ✓ ${label}`); passed++; }
    catch (err) { console.error(`  ✗ ${label}\n    ${err.message}`); failed++; }
  }
  console.log(`\nexchange paper tests: ${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
})();
