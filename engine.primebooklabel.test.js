// Migration 208: the PRIME alert's book label mirrors BOOKMAKER_LABEL, and
// API-Football's bet365 cards prices (copies of 1xbet) are refused at ingest.
const assert = require('assert');
const fs = require('fs');
const { BOOKMAKER_LABEL } = require('./lib/bookmakers');

let passed = 0;
function test(n, f) {
  try { f(); passed++; console.log(`  ✓ ${n}`); }
  catch (e) { console.error(`  ✗ ${n}: ${e.message}`); process.exitCode = 1; }
}

const sql = fs.readFileSync('migrations/208_prime_book_labels_and_bet365_cards.sql', 'utf8');
const esc = (s) => s.replace(/'/g, "''");

test('every BOOKMAKER_LABEL entry is in prime_book_label()', () => {
  for (const [key, label] of Object.entries(BOOKMAKER_LABEL)) {
    assert.ok(sql.includes(`when '${esc(key)}' then '${esc(label)}'`), `${key} -> ${label} missing`);
  }
});

test('prime_book_label() names no book BOOKMAKER_LABEL does not', () => {
  const keys = [...sql.matchAll(/when '([^']+)' then '/g)].map((m) => m[1]);
  for (const k of keys) assert.ok(k in BOOKMAKER_LABEL, `${k} is not in BOOKMAKER_LABEL`);
});

test('an unknown key still falls back to itself', () => {
  assert.ok(/else k end/.test(sql));
});

test('bet365 cards rows are refused at ingest', () => {
  assert.ok(sql.includes(`not (e->>'bookmaker' = 'bet365' and e->>'market' = 'cards')`));
});

console.log(`\nprime book label tests: ${passed} passed`);
