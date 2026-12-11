/**
 * engine.longshot.test.js — longshots we do not publish (owner, 11 Dec 2026).
 * Run: node engine.longshot.test.js
 */
'use strict';
const assert = require('assert');
const { withheldLongshot, LONGSHOT_MAX_ODDS } = require('./lib/signalTier');
let passed = 0;
const test = (n, f) => { try { f(); passed++; console.log(`  ✓ ${n}`); } catch (e) { console.error(`  ✗ ${n}: ${e.message}`); process.exitCode = 1; } };

test('7.00 and longer is withheld, whoever priced it', () => {
  assert.strictEqual(LONGSHOT_MAX_ODDS, 7);
  assert.strictEqual(withheldLongshot({ odds: 7, architecture: 'MARKET_ANCHORED' }), 'odds_7_plus');
  assert.strictEqual(withheldLongshot({ odds: 15, architecture: 'MARKET_ANCHORED' }), 'odds_7_plus');
});
test('Dixon-Coles at 3.00+ is withheld', () => {
  assert.strictEqual(withheldLongshot({ odds: 3, architecture: 'DIXON_COLES' }), 'dixon_coles_longshot');
  assert.strictEqual(withheldLongshot({ odds: 4.5, architecture: 'DIXON_COLES' }), 'dixon_coles_longshot');
});
test('market-anchored longshots under 7.00 stay', () => {
  assert.strictEqual(withheldLongshot({ odds: 3.4, architecture: 'MARKET_ANCHORED' }), null);
  assert.strictEqual(withheldLongshot({ odds: 6.99, architecture: 'MARKET_ANCHORED' }), null);
});
test('short prices are untouched for every architecture', () => {
  assert.strictEqual(withheldLongshot({ odds: 2.1, architecture: 'DIXON_COLES' }), null);
  assert.strictEqual(withheldLongshot({ odds: 2.99, architecture: 'DIXON_COLES' }), null);
});
test('an unreadable price withholds nothing', () => {
  assert.strictEqual(withheldLongshot({ odds: null, architecture: 'DIXON_COLES' }), null);
  assert.strictEqual(withheldLongshot({}), null);
});
console.log(`\n  ${passed} passed`);
