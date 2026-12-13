/**
 * engine.utm.test.js — every posted link says where it was posted (13 Dec 2026).
 */
const assert = require('assert');
const { tag } = require('./lib/utm');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ok', name); }

test('adds source, medium and campaign', () => {
  const u = new URL(tag('https://maxedge.live/match/abc', 'discord', 'signal'));
  assert.strictEqual(u.searchParams.get('utm_source'), 'discord');
  assert.strictEqual(u.searchParams.get('utm_medium'), 'organic');
  assert.strictEqual(u.searchParams.get('utm_campaign'), 'signal');
  assert.strictEqual(u.pathname, '/match/abc');
});
test('never overwrites a link that is already tagged', () => {
  const s = 'https://maxedge.live/?utm_source=x&utm_campaign=keep';
  assert.strictEqual(new URL(tag(s, 'discord', 'other')).searchParams.get('utm_source'), 'x');
});
test('returns an unparseable url unchanged and never throws', () => {
  assert.strictEqual(tag('not a url', 'discord', 'c'), 'not a url');
  assert.strictEqual(tag(null, 'discord', 'c'), null);
});
test('the Discord match link and the X routes carry a source', () => {
  const { ROUTES } = require('./lib/xCompose');
  if (ROUTES) for (const v of Object.values(ROUTES)) assert.ok(v.includes('utm_source=x'), v);
  const src = require('fs').readFileSync('./lib/discordCompose.js', 'utf8');
  assert.ok(/tag\(id != null/.test(src));
  const fl = require('fs').readFileSync('./lib/inplayFlags.js', 'utf8');
  assert.ok(/tag\(`\$\{SITE\}\/match\//.test(fl));
});

console.log(`engine.utm.test.js: ${passed} passed`);
