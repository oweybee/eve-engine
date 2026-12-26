/**
 * engine.oddsapi.test.js — The Odds API client helpers + credit guard.
 * Run: node engine.oddsapi.test.js
 */
'use strict';
const assert = require('assert');
const { quotaFromHeaders, requestCost, canSpend, mapSportKeys, parseEvent,
        sportKeysAreUnique } =
  require('./lib/oddsApi');
const { resolveMatch } = require('./ingestOddsApi');

let passed = 0;
function test(n, f) {
  try { f(); passed++; console.log(`  ✓ ${n}`); }
  catch (e) { console.error(`  ✗ ${n}: ${e.message}`); process.exitCode = 1; }
}

test('requestCost = regions x markets', () => {
  assert.strictEqual(requestCost('uk', 'h2h'), 1);
  assert.strictEqual(requestCost('uk', 'h2h,totals'), 2);
  assert.strictEqual(requestCost('uk,eu', 'h2h,totals'), 4);
  assert.strictEqual(requestCost('', ''), 1);          // never zero
});

test('quotaFromHeaders reads the authoritative counters', () => {
  const q = quotaFromHeaders({ 'x-requests-used': '812', 'x-requests-remaining': '99188',
                               'x-requests-last': '2' });
  assert.strictEqual(q.used, 812);
  assert.strictEqual(q.remaining, 99188);
  assert.strictEqual(q.lastCost, 2);
  const none = quotaFromHeaders({});
  assert.strictEqual(none.remaining, null);
});

test('credit guard: stops at the reserve, allows above it', () => {
  assert.strictEqual(canSpend({ remaining: 5000, cost: 2, reserve: 2000 }), true);
  assert.strictEqual(canSpend({ remaining: 2002, cost: 2, reserve: 2000 }), true);
  assert.strictEqual(canSpend({ remaining: 2001, cost: 2, reserve: 2000 }), false);
  assert.strictEqual(canSpend({ remaining: 0, cost: 1, reserve: 0 }), false);
  // unknown quota (before the first call) must not block the run
  assert.strictEqual(canSpend({ remaining: null, cost: 2, reserve: 2000 }), true);
});

/**
 * THE REAL /v4/sports RESPONSE, 22 Aug 2026 — every soccer entry, verbatim.
 *
 * The fixture this replaced carried `group: 'England'`, `group: 'Germany'` and
 * so on. It was authored from the v4 docs by the same hand that wrote the
 * matchers those docs were guessed into, so the tests agreed with the code and
 * both were wrong: `group` is the literal string "Soccer" on all 67 entries,
 * every matcher failed, and the account spent 0 of 100,000 credits for as long
 * as the integration existed. A fixture built from a guess tests the guess.
 *
 * Captured by `scripts/oddsApiCatalogue.js` from a runner — the-odds-api.com is
 * egress-blocked from the development environment, which is why nobody had ever
 * seen this. Regenerate it the same way; do not hand-edit an entry.
 *
 * The near-misses are kept deliberately: soccer_brazil_serie_b beside Série A,
 * the Champions League _qualification and _women variants, soccer_germany_liga3
 * beside Bundesliga 2, and the Superettan beside the Allsvenskan. A fixture
 * holding only the rows we want to match cannot catch a greedy title fallback.
 */
const SPORTS = [
  { key: 'soccer_africa_cup_of_nations', group: 'Soccer', title: 'Africa Cup of Nations', description: 'Africa Cup of Nations' },
  { key: 'soccer_argentina_primera_division', group: 'Soccer', title: 'Primera División - Argentina', description: 'Argentine Primera División' },
  { key: 'soccer_australia_aleague', group: 'Soccer', title: 'A-League', description: 'Aussie Soccer' },
  { key: 'soccer_austria_bundesliga', group: 'Soccer', title: 'Austrian Football Bundesliga', description: 'Austrian Soccer' },
  { key: 'soccer_belgium_first_div', group: 'Soccer', title: 'Belgium First Div', description: 'Belgian First Division A' },
  { key: 'soccer_brazil_campeonato', group: 'Soccer', title: 'Brazil Série A', description: 'Brasileirão Série A' },
  { key: 'soccer_brazil_serie_b', group: 'Soccer', title: 'Brazil Série B', description: 'Campeonato Brasileiro Série B' },
  { key: 'soccer_chile_campeonato', group: 'Soccer', title: 'Primera División - Chile', description: 'Campeonato Chileno' },
  { key: 'soccer_china_superleague', group: 'Soccer', title: 'Super League - China', description: 'Chinese Soccer' },
  { key: 'soccer_concacaf_gold_cup', group: 'Soccer', title: 'CONCACAF Gold Cup', description: 'CONCACAF Gold Cup' },
  { key: 'soccer_concacaf_leagues_cup', group: 'Soccer', title: 'Leagues Cup', description: 'CONCACAF Leagues Cup' },
  { key: 'soccer_conmebol_copa_america', group: 'Soccer', title: 'Copa América', description: 'CONMEBOL Copa América' },
  { key: 'soccer_conmebol_copa_libertadores', group: 'Soccer', title: 'Copa Libertadores', description: 'CONMEBOL Copa Libertadores' },
  { key: 'soccer_conmebol_copa_sudamericana', group: 'Soccer', title: 'Copa Sudamericana', description: 'CONMEBOL Copa Sudamericana' },
  { key: 'soccer_denmark_superliga', group: 'Soccer', title: 'Denmark Superliga', description: 'Danish Soccer' },
  { key: 'soccer_efl_champ', group: 'Soccer', title: 'Championship', description: 'EFL Championship' },
  { key: 'soccer_england_efl_cup', group: 'Soccer', title: 'EFL Cup', description: 'League Cup' },
  { key: 'soccer_england_league1', group: 'Soccer', title: 'League 1', description: 'EFL League 1' },
  { key: 'soccer_england_league2', group: 'Soccer', title: 'League 2', description: 'EFL League 2' },
  { key: 'soccer_epl', group: 'Soccer', title: 'EPL', description: 'English Premier League' },
  { key: 'soccer_fa_cup', group: 'Soccer', title: 'FA Cup', description: 'Football Association Challenge Cup' },
  { key: 'soccer_fifa_club_world_cup', group: 'Soccer', title: 'FIFA Club World Cup', description: 'FIFA Club World Cup' },
  { key: 'soccer_fifa_world_cup', group: 'Soccer', title: 'FIFA World Cup', description: 'FIFA World Cup 2026' },
  { key: 'soccer_fifa_world_cup_qualifiers_europe', group: 'Soccer', title: 'FIFA World Cup Qualifiers - Europe', description: 'FIFA World Cup Qualifiers - UEFA' },
  { key: 'soccer_fifa_world_cup_qualifiers_south_america', group: 'Soccer', title: 'FIFA World Cup Qualifiers - South America', description: 'FIFA World Cup Qualifiers - CONMEBOL' },
  { key: 'soccer_fifa_world_cup_winner', group: 'Soccer', title: 'FIFA World Cup Winner', description: 'FIFA World Cup Winner 2030' },
  { key: 'soccer_fifa_world_cup_womens', group: 'Soccer', title: 'FIFA Women\'s World Cup', description: 'FIFA Women\'s World Cup' },
  { key: 'soccer_finland_veikkausliiga', group: 'Soccer', title: 'Veikkausliiga - Finland', description: 'Finnish  Soccer' },
  { key: 'soccer_france_coupe_de_france', group: 'Soccer', title: 'Coupe de France', description: 'French Soccer' },
  { key: 'soccer_france_ligue_one', group: 'Soccer', title: 'Ligue 1 - France', description: 'French Soccer' },
  { key: 'soccer_france_ligue_two', group: 'Soccer', title: 'Ligue 2 - France', description: 'French Soccer' },
  { key: 'soccer_germany_bundesliga', group: 'Soccer', title: 'Bundesliga - Germany', description: 'German Soccer' },
  { key: 'soccer_germany_bundesliga2', group: 'Soccer', title: 'Bundesliga 2 - Germany', description: 'German Soccer' },
  { key: 'soccer_germany_bundesliga_women', group: 'Soccer', title: 'Frauen-Bundesliga', description: 'German Soccer' },
  { key: 'soccer_germany_dfb_pokal', group: 'Soccer', title: 'DFB-Pokal', description: 'German Soccer' },
  { key: 'soccer_germany_liga3', group: 'Soccer', title: '3. Liga - Germany', description: 'German Soccer' },
  { key: 'soccer_greece_super_league', group: 'Soccer', title: 'Super League - Greece', description: 'Greek Soccer' },
  { key: 'soccer_italy_coppa_italia', group: 'Soccer', title: 'Coppa Italia', description: 'Italian Soccer' },
  { key: 'soccer_italy_serie_a', group: 'Soccer', title: 'Serie A - Italy', description: 'Italian Soccer' },
  { key: 'soccer_italy_serie_b', group: 'Soccer', title: 'Serie B - Italy', description: 'Italian Soccer' },
  { key: 'soccer_japan_j_league', group: 'Soccer', title: 'J League', description: 'Japan Soccer League' },
  { key: 'soccer_korea_kleague1', group: 'Soccer', title: 'K League 1', description: 'Korean Soccer' },
  { key: 'soccer_league_of_ireland', group: 'Soccer', title: 'League of Ireland', description: 'Airtricity League Premier Division' },
  { key: 'soccer_mexico_ligamx', group: 'Soccer', title: 'Liga MX', description: 'Mexican Soccer' },
  { key: 'soccer_netherlands_eredivisie', group: 'Soccer', title: 'Dutch Eredivisie', description: 'Dutch Soccer' },
  { key: 'soccer_norway_eliteserien', group: 'Soccer', title: 'Eliteserien - Norway', description: 'Norwegian Soccer' },
  { key: 'soccer_poland_ekstraklasa', group: 'Soccer', title: 'Ekstraklasa - Poland', description: 'Polish Soccer' },
  { key: 'soccer_portugal_primeira_liga', group: 'Soccer', title: 'Primeira Liga - Portugal', description: 'Portugese Soccer' },
  { key: 'soccer_russia_premier_league', group: 'Soccer', title: 'Premier League - Russia', description: 'Russian Soccer' },
  { key: 'soccer_saudi_arabia_pro_league', group: 'Soccer', title: 'Saudi Pro League', description: 'Saudi Soccer' },
  { key: 'soccer_spain_copa_del_rey', group: 'Soccer', title: 'Copa del Rey', description: 'Spanish Soccer' },
  { key: 'soccer_spain_la_liga', group: 'Soccer', title: 'La Liga - Spain', description: 'Spanish Soccer' },
  { key: 'soccer_spain_segunda_division', group: 'Soccer', title: 'La Liga 2 - Spain', description: 'Spanish Soccer' },
  { key: 'soccer_spl', group: 'Soccer', title: 'Premiership - Scotland', description: 'Scottish Premiership' },
  { key: 'soccer_sweden_allsvenskan', group: 'Soccer', title: 'Allsvenskan - Sweden', description: 'Swedish Soccer' },
  { key: 'soccer_sweden_superettan', group: 'Soccer', title: 'Superettan - Sweden', description: 'Swedish Soccer' },
  { key: 'soccer_switzerland_superleague', group: 'Soccer', title: 'Swiss Superleague', description: 'Swiss Soccer' },
  { key: 'soccer_turkey_super_league', group: 'Soccer', title: 'Turkey Super League', description: 'Turkish Soccer' },
  { key: 'soccer_uefa_champs_league', group: 'Soccer', title: 'UEFA Champions League', description: 'European Champions League' },
  { key: 'soccer_uefa_champs_league_qualification', group: 'Soccer', title: 'UEFA Champions League Qualification', description: 'European Champions League Qualification' },
  { key: 'soccer_uefa_champs_league_women', group: 'Soccer', title: 'UEFA Champions League Women', description: 'European Champions League Women' },
  { key: 'soccer_uefa_euro_qualification', group: 'Soccer', title: 'UEFA Euro Qualification', description: 'European Championship Qualification' },
  { key: 'soccer_uefa_europa_conference_league', group: 'Soccer', title: 'UEFA Europa Conference League', description: 'UEFA Europa Conference League' },
  { key: 'soccer_uefa_europa_league', group: 'Soccer', title: 'UEFA Europa League', description: 'European Europa League' },
  { key: 'soccer_uefa_european_championship', group: 'Soccer', title: 'UEFA Euro', description: 'UEFA European Championship' },
  { key: 'soccer_uefa_nations_league', group: 'Soccer', title: 'UEFA Nations League', description: 'UEFA Nations League' },
  { key: 'soccer_usa_mls', group: 'Soccer', title: 'MLS', description: 'Major League Soccer' },
  { key: 'basketball_nba', group: 'Basketball', title: 'NBA', description: 'US Basketball' },
];

test('every tracked league resolves to its real sport key', () => {
  const { map, unmatched, unavailable, renamed, collisions } = mapSportKeys(SPORTS);

  // The English pyramid, which is where a shifted table does its damage:
  // e1 is the CHAMPIONSHIP, not League One. A table that reads the digit
  // instead of the code polls the Championship twice and League Two never.
  assert.strictEqual(map.epl, 'soccer_epl');
  assert.strictEqual(map.e1, 'soccer_efl_champ');
  assert.strictEqual(map.e2, 'soccer_england_league1');
  assert.strictEqual(map.e3, 'soccer_england_league2');
  assert.strictEqual(map.eng_league_cup, 'soccer_england_efl_cup');

  assert.strictEqual(map.sc0, 'soccer_spl');
  assert.strictEqual(map.laliga, 'soccer_spain_la_liga');
  assert.strictEqual(map.sp2, 'soccer_spain_segunda_division');
  assert.strictEqual(map.bundesliga, 'soccer_germany_bundesliga');
  assert.strictEqual(map.d2, 'soccer_germany_bundesliga2');
  assert.strictEqual(map.seriea, 'soccer_italy_serie_a');
  assert.strictEqual(map.i2, 'soccer_italy_serie_b');
  assert.strictEqual(map.ligue1, 'soccer_france_ligue_one');
  assert.strictEqual(map.f2, 'soccer_france_ligue_two');
  assert.strictEqual(map.n1, 'soccer_netherlands_eredivisie');
  assert.strictEqual(map.p1, 'soccer_portugal_primeira_liga');
  assert.strictEqual(map.t1, 'soccer_turkey_super_league');
  assert.strictEqual(map.g1, 'soccer_greece_super_league');
  assert.strictEqual(map.b1, 'soccer_belgium_first_div');
  assert.strictEqual(map.brazil_seriea, 'soccer_brazil_campeonato');
  assert.strictEqual(map.argentina_ligaprofesional, 'soccer_argentina_primera_division');
  assert.strictEqual(map.japan_j1league, 'soccer_japan_j_league');
  assert.strictEqual(map.ireland_premierdivision, 'soccer_league_of_ireland');
  assert.strictEqual(map.russia_premierleague, 'soccer_russia_premier_league');
  assert.strictEqual(map.ucl, 'soccer_uefa_champs_league');
  assert.strictEqual(map.uecl, 'soccer_uefa_europa_conference_league');
  assert.strictEqual(map.uel, 'soccer_uefa_europa_league');
  assert.strictEqual(map.fa_cup, 'soccer_fa_cup');

  // 38 of 40 (UEL and the FA Cup added 9 Dec 2026). THE OTHER TWO ARE NOT A BUG HERE: the catalogue carries no
  // England National League and no Romanian division, so `ec` and
  // romania_superliga are `unavailable` — a fact about the feed. The test
  // asserts the COUNT so a future catalogue that adds one is noticed.
  assert.strictEqual(Object.keys(map).length, 38, "expected 38 of 40 to resolve");
  assert.deepStrictEqual(unavailable.sort(), ['ec', 'romania_superliga']);
  assert.deepStrictEqual(unmatched, [], 'nothing we expect a key for may be missing');
  assert.deepStrictEqual(renamed, [], 'no rename against the captured catalogue');
  assert.deepStrictEqual(collisions, [], 'two leagues must never share a sport key');
});

test('the dictionary itself has no two leagues claiming one key', () => {
  assert.deepStrictEqual(sportKeysAreUnique(), []);
});

test('no non-soccer key can enter the map', () => {
  const { map } = mapSportKeys(SPORTS);
  for (const v of Object.values(map)) {
    assert.ok(String(v).startsWith('soccer'), `non-soccer key mapped: ${v}`);
  }
});

test('the near-misses in the catalogue are not swallowed', () => {
  const { map } = mapSportKeys(SPORTS);
  const taken = new Set(Object.values(map));
  // Each of these sits one greedy regex away from a league we DO want.
  for (const trap of ['soccer_brazil_serie_b', 'soccer_germany_liga3',
                      'soccer_sweden_superettan', 'soccer_uefa_champs_league_women',
                      'soccer_uefa_champs_league_qualification']) {
    assert.ok(!taken.has(trap), `${trap} was claimed by a tracked league`);
  }
});

test('the title fallback fires on a renamed key, and refuses an ambiguous one', () => {
  // Rename EPL's key; the title still says "EPL", so it resolves and REPORTS.
  const renamedCat = SPORTS.map(s =>
    s.key === 'soccer_epl' ? { ...s, key: 'soccer_epl_v2' } : s);
  const r = mapSportKeys(renamedCat);
  assert.strictEqual(r.map.epl, 'soccer_epl_v2');
  assert.ok(r.renamed.some(m => m.includes('epl')), 'a rename must be reported');

  // Two entries answering one title is refused rather than resolved to
  // whichever came first — a wrong league is worse than a missing one.
  const ambiguous = SPORTS
    .filter(s => s.key !== 'soccer_epl')
    .concat([{ key: 'soccer_epl_a', group: 'Soccer', title: 'EPL', description: 'x' },
             { key: 'soccer_epl_b', group: 'Soccer', title: 'EPL', description: 'y' }]);
  const amb = mapSportKeys(ambiguous);
  assert.strictEqual(amb.map.epl, undefined, 'ambiguity must not resolve');
  assert.ok(amb.unmatched.includes('epl'), 'and must be reported');
});

test('an empty catalogue resolves nothing and says so — it does not throw', () => {
  const empty = mapSportKeys([]);
  assert.deepStrictEqual(empty.map, {});
  assert.ok(empty.unmatched.length + empty.unavailable.length === 40);
  assert.deepStrictEqual(mapSportKeys(null).map, {});
});

test('mapSportKeys honours includeCups=false', () => {
  const { map } = mapSportKeys(SPORTS, { includeCups: false });
  assert.strictEqual(map.epl, 'soccer_epl');
  assert.strictEqual(map.ucl, undefined, 'cups excluded');
  assert.strictEqual(map.eng_league_cup, undefined, 'cups excluded');
});

test('targetLeagues narrows the set, as an array or an option', () => {
  const asArray = mapSportKeys(SPORTS, ['epl', 'laliga']);
  assert.deepStrictEqual(Object.keys(asArray.map).sort(), ['epl', 'laliga']);
  const asOpt = mapSportKeys(SPORTS, { targetLeagues: ['epl'] });
  assert.deepStrictEqual(Object.keys(asOpt.map), ['epl']);
});

const EVENT = {
  home_team: 'Arsenal', away_team: 'Chelsea', commence_time: '2026-08-15T14:00:00Z',
  bookmakers: [
    { key: 'skybet', markets: [
      { key: 'h2h', outcomes: [
        { name: 'Arsenal', price: 2.10 }, { name: 'Chelsea', price: 3.60 },
        { name: 'Draw', price: 3.50 }] },
      { key: 'totals', outcomes: [
        { name: 'Over', point: 2.5, price: 1.95 }, { name: 'Under', point: 2.5, price: 1.90 },
        { name: 'Over', point: 3.5, price: 3.20 }] },
    ] },
    { key: 'paddypower', markets: [
      { key: 'h2h', outcomes: [
        { name: 'Arsenal', price: 2.05 }, { name: 'Chelsea', price: 3.75 },
        { name: 'Draw', price: 3.40 }] }] },
    { key: 'brokenbook', markets: [{ key: 'h2h', outcomes: [{ name: 'Arsenal', price: 2.0 }] }] },
  ],
};

test('parseEvent → engine odds rows, correct totals convention', () => {
  const rows = parseEvent(EVENT);
  const h2h = rows.filter(r => r.market === 'h2h');
  assert.strictEqual(h2h.length, 2, 'incomplete bookmaker dropped');
  const sky = h2h.find(r => r.bookmaker === 'skybet');
  assert.strictEqual(sky.home_odds, 2.10);
  assert.strictEqual(sky.away_odds, 3.60);
  assert.strictEqual(sky.draw_odds, 3.50);
  const tot = rows.find(r => r.market === 'totals');
  assert.strictEqual(tot.market_line, 2.5);
  assert.strictEqual(tot.home_odds, 1.95, 'home_odds = OVER (engine convention)');
  assert.strictEqual(tot.away_odds, 1.90, 'away_odds = UNDER');
  assert.ok(rows.every(r => r.market_line === null || r.market_line === 2.5),
    'only the target totals line');
});

test('resolveMatch: name normalisation + kickoff proximity', () => {
  const { clubKey } = require('./lib/lambdaBoard');
  const ko = new Date('2026-08-15T14:00:00Z').getTime();
  const idx = new Map([[`${clubKey('Arsenal')}|${clubKey('Chelsea')}`,
                        [{ id: 'match-1', ko }]]]);
  assert.strictEqual(resolveMatch(idx, EVENT), 'match-1');
  // >90min away → no match
  assert.strictEqual(resolveMatch(idx,
    { ...EVENT, commence_time: '2026-08-15T18:00:00Z' }), null);
  // unknown teams → no match, never a wrong join
  assert.strictEqual(resolveMatch(idx,
    { ...EVENT, home_team: 'Unknown FC' }), null);
});

test('short-name variants still resolve (Man City / Manchester City)', () => {
  const { clubKey } = require('./lib/lambdaBoard');
  const ko = new Date('2026-08-15T14:00:00Z').getTime();
  const idx = new Map([[`${clubKey('Man City')}|${clubKey('Arsenal')}`,
                        [{ id: 'm2', ko }]]]);
  assert.strictEqual(resolveMatch(idx, { home_team: 'Manchester City', away_team: 'Arsenal',
    commence_time: '2026-08-15T14:00:00Z' }), 'm2');
});

test('parseEvent reads BTTS as Yes in home_odds, No in away_odds', () => {
  const { parseEvent } = require('./lib/oddsApi');
  const rows = parseEvent({ home_team: 'Derby County', away_team: 'Bristol City', bookmakers: [
    { key: 'skybet', markets: [{ key: 'btts', outcomes: [{ name: 'Yes', price: 1.8 }, { name: 'No', price: 2.0 }] }] },
    { key: 'coral', markets: [{ key: 'btts', outcomes: [{ name: 'Yes', price: 1.8 }] }] },
  ] });
  assert.strictEqual(rows.length, 1, 'a half-priced market is dropped');
  assert.deepStrictEqual([rows[0].market, rows[0].market_line, rows[0].home_odds, rows[0].away_odds, rows[0].draw_odds],
    ['btts', null, 1.8, 2.0, null]);
});

test('full English names resolve to our short ones (Derby County -> Derby)', () => {
  const { clubKey } = require('./lib/lambdaBoard');
  const ko = new Date('2026-12-12T15:00:00Z').getTime();
  const at = '2026-12-12T15:00:00Z';
  const pairs = [['Derby', 'Bristol City', 'Derby County', 'Bristol City'],
    ['Preston', 'Middlesbrough', 'Preston North End', 'Middlesbrough'],
    ['Sheffield Utd', 'Burnley', 'Sheffield United', 'Burnley'],
    ['Charlton', 'Swansea', 'Charlton Athletic', 'Swansea City'],
    ['West Ham', 'Bristol City', 'West Ham United', 'Bristol City'],
    ['Wycombe', 'Plymouth', 'Wycombe Wanderers', 'Plymouth Argyle']];
  pairs.forEach(([oh, oa, th, ta], i) => {
    const idx = new Map([[`${clubKey(oh)}|${clubKey(oa)}`, [{ id: `f${i}`, ko }]]]);
    assert.strictEqual(resolveMatch(idx, { home_team: th, away_team: ta, commence_time: at }), `f${i}`, th);
  });
});

test('the fallback refuses when two fixtures share the loose pair', () => {
  const { clubKey } = require('./lib/lambdaBoard');
  const ko = new Date('2026-12-12T15:00:00Z').getTime();
  const idx = new Map([
    [`${clubKey('Bristol City')}|${clubKey('Oxford')}`, [{ id: 'a', ko }]],
    [`${clubKey('Bristol Rovers')}|${clubKey('Oxford')}`, [{ id: 'b', ko }]],
  ]);
  assert.strictEqual(resolveMatch(idx, { home_team: 'Bristol', away_team: 'Oxford United',
    commence_time: '2026-12-12T15:00:00Z' }), null);
  // An exact spelling still wins outright.
  assert.strictEqual(resolveMatch(idx, { home_team: 'Bristol City', away_team: 'Oxford',
    commence_time: '2026-12-12T15:00:00Z' }), 'a');
  // Sheffield Wednesday is never Sheffield United.
  const idx2 = new Map([[`${clubKey('Sheffield Wednesday')}|${clubKey('Burnley')}`, [{ id: 'w', ko }]]]);
  assert.strictEqual(resolveMatch(idx2, { home_team: 'Sheffield United', away_team: 'Burnley',
    commence_time: '2026-12-12T15:00:00Z' }), null);
});


test('bulk markets: btts is dropped, never sent (it 422s every league, 11-17 Dec 2026)', () => {
  const { bulkMarkets } = require('./lib/oddsApi');
  assert.deepStrictEqual(bulkMarkets('h2h,totals,btts'), { markets: 'h2h,totals', dropped: ['btts'] });
  assert.deepStrictEqual(bulkMarkets(' h2h , totals '), { markets: 'h2h,totals', dropped: [] });
  assert.deepStrictEqual(bulkMarkets('btts'), { markets: '', dropped: ['btts'] });
});

test('every default pre-match market is one the bulk endpoint accepts', () => {
  const fs = require('fs');
  const { BULK_MARKETS } = require('./lib/oddsApi');
  const sources = [fs.readFileSync('./.github/workflows/engine.yml', 'utf8'),
                   fs.readFileSync('./ingestOddsApi.js', 'utf8'),
                   fs.readFileSync('./lib/oddsApiBudget.js', 'utf8')].join('\n');
  const found = [...sources.matchAll(/(?:MARKETS_PREMATCH[^\n]*?\|\|\s*|marketsPrematch\s*=\s*)'([^']+)'/g)].map((m) => m[1]);
  assert.ok(found.length >= 3, `expected the three defaults, found ${found.length}`);
  for (const list of found) for (const m of list.split(',')) {
    assert.ok(BULK_MARKETS.includes(m.trim()), `default market "${m}" is not offered by the bulk endpoint`);
  }
});


test('per-match: parses BTTS, DNB, double chance, corners and cards into the stored shapes', () => {
  const { parseEventMarkets, eventCost } = require('./lib/oddsApiEvents');
  const ev = { home_team: 'Arsenal', away_team: 'Chelsea', bookmakers: [
    { key: 'skybet', markets: [
      { key: 'btts', outcomes: [{ name: 'Yes', price: 1.8 }, { name: 'No', price: 2.0 }] },
      { key: 'draw_no_bet', outcomes: [{ name: 'Arsenal', price: 1.6 }, { name: 'Chelsea', price: 2.3 }] },
      { key: 'double_chance', outcomes: [{ name: 'Arsenal/Draw', price: 1.2 }, { name: 'Arsenal/Chelsea', price: 1.3 },
                                          { name: 'Draw/Chelsea', price: 1.9 }] },
      { key: 'alternate_totals_corners', outcomes: [
        { name: 'Over', point: 9.5, price: 1.9 }, { name: 'Under', point: 9.5, price: 1.85 },
        { name: 'Over', point: 10.25, price: 2.1 }, { name: 'Under', point: 10.25, price: 1.7 },   // quarter line: dropped
        { name: 'Over', point: 4.5, price: 1.1 }, { name: 'Under', point: 4.5, price: 6.0 },        // out of range: dropped
        { name: 'Over', point: 11.5, price: 2.6 } ] },                                              // one side: dropped
      { key: 'alternate_totals_cards', outcomes: [{ name: 'Over', point: 4.5, price: 1.95 }, { name: 'Under', point: 4.5, price: 1.8 }] },
    ] },
  ] };
  const { odds, extra } = parseEventMarkets(ev);
  assert.deepStrictEqual(odds, [{ bookmaker: 'skybet', market: 'btts', market_line: null, home_odds: 1.8, draw_odds: null, away_odds: 2.0 }]);
  const by = m => extra.filter(r => r.market === m);
  assert.deepStrictEqual(by('dnb').map(r => [r.home_odds, r.away_odds]), [[1.6, 2.3]]);
  assert.deepStrictEqual(by('dc').map(r => [r.home_odds, r.draw_odds, r.away_odds]), [[1.2, 1.3, 1.9]], 'home=1X, draw=12, away=X2');
  assert.deepStrictEqual(by('corners').map(r => [r.market_line, r.home_odds, r.away_odds]), [[9.5, 1.9, 1.85]]);
  assert.deepStrictEqual(by('cards').map(r => [r.market_line, r.home_odds, r.away_odds]), [[4.5, 1.95, 1.8]]);
  assert.strictEqual(eventCost(ev, 'uk'), 5, 'one credit per market returned');
});

test('per-match: double chance written in "or" form still maps; an unknown side is refused', () => {
  const { parseEventMarkets } = require('./lib/oddsApiEvents');
  const mk = names => ({ home_team: 'Arsenal', away_team: 'Chelsea', bookmakers: [{ key: 'coral', markets: [
    { key: 'double_chance', outcomes: names.map(([n, p]) => ({ name: n, price: p })) }] }] });
  assert.strictEqual(parseEventMarkets(mk([['Arsenal or Draw', 1.2], ['Arsenal or Chelsea', 1.3], ['Draw or Chelsea', 1.9]])).extra.length, 1);
  assert.strictEqual(parseEventMarkets(mk([['Arsenal/Draw', 1.2], ['Arsenal/Spurs', 1.3], ['Draw/Chelsea', 1.9]])).extra.length, 0);
});

test('per-match: only fixtures inside 24h, soonest first', () => {
  const { planEventPolls } = require('./lib/oddsApiEvents');
  const now = Date.parse('2026-12-17T07:00:00Z');
  const at = h => new Date(now + h * 3_600_000).toISOString();
  const events = [
    { id: 'far', sportKey: 's', matchId: 'm1', commence: at(30) },
    { id: 'tonight', sportKey: 's', matchId: 'm2', commence: at(13) },
    { id: 'soon', sportKey: 's', matchId: 'm3', commence: at(2) },
    { id: 'gone', sportKey: 's', matchId: 'm4', commence: at(-1) },
    { id: 'nomatch', sportKey: 's', matchId: null, commence: at(5) },
  ];
  assert.deepStrictEqual(planEventPolls({ events, now }).map(e => e.id), ['soon', 'tonight']);
  // tonight polled 2h ago: not again until it is inside 3h
  assert.deepStrictEqual(planEventPolls({ events, now, lastPolled: { tonight: at(-2) } }).map(e => e.id), ['soon']);
  // soon polled 1h ago (inside its 3h interval): skipped; polled 4h ago: due again
  assert.deepStrictEqual(planEventPolls({ events, now, lastPolled: { soon: at(-1), tonight: at(-1) } }).map(e => e.id), []);
  assert.deepStrictEqual(planEventPolls({ events, now, lastPolled: { soon: at(-4), tonight: at(-1) } }).map(e => e.id), ['soon']);
});

test('per-match: a midnight poll is repeated at 6h, then once inside 3h, and no more (Boxing Day 2026)', () => {
  const { planEventPolls } = require('./lib/oddsApiEvents');
  const ko = Date.parse('2026-12-26T15:00:00Z');
  const events = [{ id: 'e', sportKey: 's', matchId: 'm', commence: new Date(ko).toISOString() }];
  const lastPolled = {}; const asked = [];
  for (let now = ko - 30 * 3_600_000; now < ko; now += 5 * 60_000) {
    if (!planEventPolls({ events, lastPolled, now }).length) continue;
    lastPolled.e = new Date(now).toISOString();
    asked.push((ko - now) / 3_600_000);
  }
  assert.deepStrictEqual(asked.map(h => +h.toFixed(1)), [24, 6, 2.6]);
});

test('per-match markets never go to the bulk endpoint', () => {
  const { EVENT_MARKETS } = require('./lib/oddsApiEvents');
  const { BULK_MARKETS, bulkMarkets } = require('./lib/oddsApi');
  for (const m of EVENT_MARKETS) assert.ok(!BULK_MARKETS.includes(m), `${m} is a bulk market`);
  assert.strictEqual(bulkMarkets(EVENT_MARKETS.join(',')).markets, '');
});


test('per-match: goals totals stored on half-goal lines only', () => {
  const { parseEventMarkets } = require('./lib/oddsApiEvents');
  const ev = { home_team: 'A', away_team: 'B', bookmakers: [{ key: 'coral', markets: [{ key: 'alternate_totals', outcomes: [
    { name: 'Over', point: 2.5, price: 1.9 }, { name: 'Under', point: 2.5, price: 1.95 },
    { name: 'Over', point: 3, price: 2.4 }, { name: 'Under', point: 3, price: 1.6 },
    { name: 'Over', point: 1.5, price: 1.3 }, { name: 'Under', point: 1.5, price: 3.4 } ] }] }] };
  const rows = parseEventMarkets(ev).odds;
  assert.deepStrictEqual(rows.map(r => [r.market, r.market_line, r.home_odds, r.away_odds]).sort(),
    [['totals', 1.5, 1.3, 3.4], ['totals', 2.5, 1.9, 1.95]]);
});

test('resolveMatch: same-league fallback finds a fixture when one club is spelled differently', () => {
  const { resolveMatch } = require('./ingestOddsApi');
  const { clubKey } = require('./lib/lambdaBoard');
  const at = '2026-12-17T20:00:00Z', ko = Date.parse(at);
  const fx = (id, h, a, t = ko) => ({ id, ko: t, h: clubKey(h), a: clubKey(a) });
  const league = [fx('pana', 'Panathinaikos', 'Brighton'), fx('rs', 'FK Crvena Zvezda', 'Trabzonspor'),
                  fx('hearts', 'Pafos', 'Heart Of Midlothian'), fx('other', 'Gent', 'Brann')];
  const idx = new Map();
  const ev = (h, a) => ({ home_team: h, away_team: a, commence_time: at });
  assert.strictEqual(resolveMatch(idx, ev('Panathinaikos', 'Brighton and Hove Albion'), league), 'pana');
  assert.strictEqual(resolveMatch(idx, ev('Red Star Belgrade', 'Trabzonspor'), league), 'rs');
  assert.strictEqual(resolveMatch(idx, ev('Pafos FC', 'Hearts'), league), 'hearts');
  // orientation matters: Brighton as the HOME side is not this fixture
  assert.strictEqual(resolveMatch(idx, ev('Brighton and Hove Albion', 'Somebody'), league), null);
  assert.strictEqual(resolveMatch(idx, ev('Somebody', 'Panathinaikos'), league), null);
  // outside the kickoff window: no match
  assert.strictEqual(resolveMatch(idx, { ...ev('Panathinaikos', 'Brighton'), commence_time: '2026-12-18T20:00:00Z' }, league), null);
  // two candidates in the slot: refused, never guessed
  const twice = [...league, fx('dup', 'Panathinaikos B', 'Brann')];
  assert.strictEqual(resolveMatch(idx, ev('Panathinaikos', 'Nobody'), twice), null);
  // no league index: the old behaviour (no fallback)
  assert.strictEqual(resolveMatch(idx, ev('Panathinaikos', 'Brighton and Hove Albion')), null);
});

console.log(`\nodds api tests: ${passed} passed${process.exitCode ? ' (with failures)' : ''}`);
