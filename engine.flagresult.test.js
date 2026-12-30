'use strict';
// lib/flagResult and postInplayFlags.endedPass — the full-time follow-up to an in-play flag.

process.env.DISCORD_POSTING_ENABLED = '0';
const assert = require('assert');
const { mainFlag, finishedMatch, grade, resultLine, resultStory, resultPost, xResultText, byLeague, RESULT_FRAMES, nightRow, nightPost, xNightText, NIGHT_FRAMES } = require('./lib/flagResult');
const { flagResultCard } = require('./lib/flagResultCard');
const { skeletonOf, SIMILARITY_WINDOW } = require('./lib/xGuard');

let n = 0;
const ok = name => { n++; console.log(`ok ${n} ${name}`); };
const t = (name, fn) => { fn(); ok(name); };

/** "10a 45+2h 40ar" -> API-Football events: minute, side, r = red card. */
const feed = s => s.split(' ').filter(Boolean).map((x, i) => {
  const [, m, extra, side, red] = /^(\d+)(?:\+(\d+))?([ha])(r?)$/.exec(x);
  return { type: red ? 'Card' : 'Goal', detail: red ? 'Red Card' : 'Normal Goal', team: { id: side === 'h' ? 1 : 2 },
    time: { elapsed: +m, extra: extra ? +extra : null }, player: { id: 100 + i, name: `P${i}` } };
});
const fixture = (h, a, events, over = {}) => ({ fixture: { id: 9, status: { short: 'FT' } }, goals: { home: h, away: a },
  teams: { home: { id: 1 }, away: { id: 2 } }, events: feed(events), ...over });
const ROW = { id: 'm1', home: 'Everton', away: 'Sunderland', league: 'Premier League', leagueExt: '39' };
const done = (h, a, events, over) => finishedMatch(fixture(h, a, events, over), ROW);
const flag = (key, minute, over = {}) => { const [kind, side] = key.split(':');
  return { flag_key: key, kind, side: side === 'match' ? null : side, est_minute: minute, match_id: 'm1', posted_at: '2026-12-29T15:00:00Z', ...over }; };

t('real matches of 26 and 28 Dec grade as the database graded them', () => {
  for (const [h, a, ev, key, min, want] of [
    [0, 2, '41a 70a', 'fav-trailing:home', 42, 'no'], [3, 1, '15a 21h 38h 55h', 'fav-trailing:home', 17, 'yes'],
    [1, 1, '19a 73h', 'fav-trailing:home', 23, 'yes'], [2, 1, '24h 45+2a 64h', 'fav-trailing:away', 26, 'no'],
    [1, 1, '22h 36a', 'pressure:home', 42, 'no'], [1, 1, '45+1a 60h', 'pressure:away', 33, 'yes'],
    [0, 1, '30a', 'pressure:home', 29, 'no'], [0, 3, '45hr 82a 86a 90+2a', 'red-card:home:1', 45, 'yes'],
    [0, 0, '', 'goals-due:match', 30, 'no'], [1, 1, '85a 90+4h', 'goals-due:match', 29, 'yes'],
  ]) assert.strictEqual(grade(done(h, a, ev), flag(key, min)), want, `${key} ${ev}`);
});

t('a flag raised on a struck-off goal gets no follow-up', () => {
  assert.strictEqual(grade(done(1, 1, '70h 77a'), flag('fav-trailing:away', 20)), null);
  assert.strictEqual(grade(done(1, 0, '12h'), flag('goals-due:match', 33)), null);
  assert.strictEqual(grade(done(1, 0, '12h'), flag('red-card:home:1', 33)), null);
});

t('no result until the match is over and the goals add up to the score', () => {
  assert(done(1, 0, '12h'));
  assert.strictEqual(done(2, 0, '12h'), null);
  for (const short of ['2H', 'ET', 'AET', 'PEN', 'AWD']) assert.strictEqual(done(1, 0, '12h', { fixture: { status: { short } } }), null);
});

t('a manager sent off is not a man down, and one dismissal counts once', () => {
  const lineups = [{ team: { id: 1 }, startXI: [{ player: { id: 100 } }], substitutes: [] }];
  const m = done(0, 0, '40hr 50hr', { lineups });                       // ids 100 (player) and 101 (not in the squad)
  assert.strictEqual(m.events.filter(e => e.kind === 'red').length, 1);
  const twice = fixture(0, 0, '40hr 52hr'); twice.events[1].player = twice.events[0].player;
  assert.strictEqual(finishedMatch(twice, ROW).events.length, 1);
});

t('the kind picks the flag and the league picks the X order, never the result', () => {
  const flags = [flag('goals-due:match', 30, { outcome: 'yes' }), flag('pressure:home', 20, { outcome: 'yes' }), flag('fav-trailing:home', 40, { outcome: 'no' })];
  assert.strictEqual(mainFlag(flags).kind, 'fav-trailing');
  const x = (leagueExt, outcome) => ({ match: { leagueExt }, flag: flag('fav-trailing:home', 10), outcome });
  assert.deepStrictEqual([x('42', 'yes'), x('39', 'no'), x('140', 'yes')].sort(byLeague).map(q => q.match.leagueExt), ['39', '140', '42']);
});

t('the line says what happened, miss or not', () => {
  const line = (h, a, ev, key, min) => { const m = done(h, a, ev), f = flag(key, min); return resultLine(m, f, grade(m, f)); };
  assert.strictEqual(line(3, 1, '10a 59h 60h 67h', 'fav-trailing:home', 20), 'Everton came back to win 3-1.');
  assert.strictEqual(line(1, 2, '10h 59a 60a', 'fav-trailing:away', 20), 'Sunderland came back to win 2-1.');
  assert.strictEqual(line(0, 2, '41a 70a', 'fav-trailing:home', 42), "Everton couldn't come back.");
  assert.strictEqual(line(0, 1, '30a', 'pressure:home', 29), 'Everton never scored.');
  assert.strictEqual(line(1, 1, '45+1a 60h', 'pressure:away', 33), 'Sunderland got their goal.');
  assert.strictEqual(line(0, 1, '20hr 60a', 'red-card:home:1', 21), 'Everton lost it with ten men.');
  assert.strictEqual(line(0, 0, '', 'goals-due:match', 30), 'It finished 0-0.');
  assert.strictEqual(line(1, 0, '71h', 'goals-due:match', 31), "The first goal took until 71'.");
});

t('the two steps split the match at the moment we posted', () => {
  const st = (h, a, ev, key, min) => resultStory(done(h, a, ev), flag(key, min));
  // Tottenham 1-1 Brighton, 29 Dec: both goals came first. "No goal" beside 1-1 confused Owen.
  assert.deepStrictEqual(st(1, 1, '4h 33a', 'pressure:away', 39),
    { at: '39 mins', then: 'Sunderland were creating most of the chances.', scoreThen: '1-1', after: ['No more goals.'] });
  const m = done(1, 1, '4h 33a'), f = flag('pressure:away', 39);
  assert.strictEqual(resultLine(m, f, 'no'), "Sunderland didn't score again.");
  assert.deepStrictEqual(st(3, 1, '10a 59h 60h 67h', 'fav-trailing:home', 20).after, ["Everton scored on 59', 60' and 67'."]);
  assert.strictEqual(st(0, 2, '44a 70a', 'fav-trailing:home', 42).scoreThen, '0-1');      // the goal that raised it
  assert.strictEqual(st(2, 1, '20a 24h 60h', 'fav-trailing:home', 25).scoreThen, '0-1');  // level by the estimate, behind when posted
  assert.deepStrictEqual(st(0, 0, '', 'goals-due:match', 30), { at: '30 mins', then: 'Goals were expected, but nobody had scored.', scoreThen: '0-0', after: ['No goals.'] });
  assert.strictEqual(st(0, 1, '20hr 60a 80hr', 'red-card:home:1', 21).then, 'Everton were down to ten men.');
});

t('posts carry no dash, no link on X, and more shapes than the guard remembers', () => {
  const m = done(0, 2, '41a 70a'), f = flag('fav-trailing:home', 42), line = resultLine(m, f, 'no');
  const shapes = RESULT_FRAMES.map((_, i) => xResultText(m, f, line, i));
  assert(new Set(shapes.map(skeletonOf)).size > SIMILARITY_WINDOW);
  for (const s of [...shapes, JSON.stringify(resultPost(m, f, line))]) assert(!/[–—]/.test(s), s);
  for (const s of shapes) { assert(!/https?:/.test(s)); assert(s.length <= 280, `${s.length}`); }
});

t('a row of the nightly picture says what we saw and what came of it', () => {
  const row = (h, a, ev, key, min) => { const m = done(h, a, ev), f = flag(key, min); const q = nightRow(m, f, grade(m, f)); return [q.saw, q.after, q.good]; };
  assert.deepStrictEqual(row(1, 1, '4h 33a', 'pressure:away', 39), ['Sunderland on top at 39 mins', "Didn't score again", false]);
  assert.deepStrictEqual(row(0, 6, '20a 30a 40a 50a 60a 70a', 'fav-trailing:home', 28), ['Everton favourites, behind at 28 mins', 'Lost anyway', false]);
  assert.deepStrictEqual(row(2, 2, '20a 40h 60a 80h', 'fav-trailing:home', 31), ['Everton favourites, behind at 31 mins', 'Got a draw', true]);
  assert.deepStrictEqual(row(0, 0, '47hr', 'red-card:home:1', 47), ['Everton down to ten at 47 mins', 'Got a draw', true]);
  assert.deepStrictEqual(row(0, 0, '', 'goals-due:match', 33), ['0-0 at 33 mins, goals expected', 'Stayed 0-0', false]);
  // Norwich v Charlton, 29 Dec: "goals expected" went out two minutes in, on a wrong clock.
  assert.strictEqual(grade(done(1, 0, '60h'), flag('goals-due:match', 2)), null);
});

t('the nightly posts fit, carry no link on X, and rotate', () => {
  const long = finishedMatch(fixture(5, 0, '1h 2h 3h 4h 5h'), { ...ROW, home: 'Borussia Mönchengladbach', away: 'Brighton & Hove Albion' });
  const f = flag('fav-trailing:away', 28), rows = Array.from({ length: 18 }, () => nightRow(long, f, 'no'));
  const shapes = NIGHT_FRAMES.map((_, i) => xNightText(rows, i));
  assert(new Set(shapes.map(skeletonOf)).size > SIMILARITY_WINDOW);
  for (const x of shapes) { assert(x.length <= 280, `${x.length}`); assert(!/https?:|[–—]/.test(x)); }
  assert.strictEqual(nightPost(rows, 'Tuesday 29 December', ['a.png', 'b.png']).embeds.length, 2);
});

// ── the pass, with every outside call faked ─────────────────────────────────

const NOW = Date.parse('2026-12-29T17:00:00Z');
function fakeDb(tables) {
  const writes = [];
  const from = name => {
    const filters = []; let op = null, patch = null;
    const rows = () => (tables[name] ?? []).filter(r => filters.every(f => f(r)));
    const q = {
      select: () => q, order: () => q, limit: () => q, range: () => q, not: (c, _, v) => { filters.push(x => !String(x[c]).includes(v.replace(/%/g, ''))); return q; }, maybeSingle: () => q,
      in: (c, v) => { filters.push(r => v.includes(r[c])); return q; }, gte: () => q,
      eq: (c, v) => { filters.push(r => r[c] === v); return q; }, neq: (c, v) => { filters.push(r => r[c] !== v); return q; },
      insert: row => { op = 'insert'; patch = row; return q; }, update: row => { op = 'update'; patch = row; return q; }, delete: () => { op = 'delete'; return q; },
      then: res => {
        if (op) { writes.push([op, name, patch]); if (op === 'insert') (tables[name] ??= []).push({ posted_at: new Date().toISOString(), ...patch }); return Promise.resolve({ error: null }).then(res); }
        return Promise.resolve({ data: rows(), count: rows().length, error: null }).then(res);
      },
    };
    return q;
  };
  return { from, writes };
}

(async () => {
  process.env.INPLAY_FLAGS_CARD = '0';
  const sentPosts = [];
  const client = require('./lib/discordClient');
  client.postWebhook = async (_, p) => { sentPosts.push(p); return { message_id: 'd1' }; };
  client.postWebhookFiles = async (_, p, fs) => { client.postWebhookFiles.calls.push(fs); return { message_id: 'd2' }; };
  const { endedPass } = require('./postInplayFlags');

  const f = flag('fav-trailing:home', 42, { home: 'Everton', away: 'Sunderland', posted_at: '2026-12-29T15:42:00Z' });
  const tables = { v_inplay_flag_outcomes: [f], inplay_flag_x_posts: [],
    matches: [{ id: 'm1', external_id: '9', kickoff_at: '2026-12-29T15:00:00Z', league: { name: 'Premier League', external_id: '39' } }] };
  const getFixtures = async ids => { assert.deepStrictEqual(ids, ['9']); return new Map([['9', fixture(0, 2, '41a 70a')]]); };
  const db = fakeDb(tables);
  assert.strictEqual(await endedPass(db, 'hook', { now: NOW, getFixtures }), 1);
  assert(sentPosts[0].embeds[0].title.includes("Everton couldn't come back."));
  assert(db.writes.every(w => w[1] === 'inplay_flag_x_posts'), 'the follow-up must never write to inplay_flag_posts');
  ok('a miss is posted, and its ledger row stays out of the graded flags table');

  assert.strictEqual(await endedPass(db, 'hook', { now: NOW, getFixtures: async () => assert.fail('asked again') }), 0);
  assert.strictEqual(sentPosts.length, 1);
  ok('one follow-up per match, however often the pass runs');

  const early = fakeDb({ ...tables, inplay_flag_x_posts: [], matches: [{ ...tables.matches[0], kickoff_at: '2026-12-29T15:30:00Z' }] });
  assert.strictEqual(await endedPass(early, 'hook', { now: NOW, getFixtures: async () => assert.fail('too early') }), 0);
  const old = fakeDb({ ...tables, inplay_flag_x_posts: [], matches: [{ ...tables.matches[0], kickoff_at: '2026-12-29T12:00:00Z' }] });
  assert.strictEqual(await endedPass(old, 'hook', { now: NOW, getFixtures: async () => assert.fail('too late') }), 0);
  ok('nothing is asked before a match can be over, or posted hours after it');

  const redM = done(1, 3, '20hr 22a 50a 60h 88a'), redF = flag('red-card:home:1', 21);
  // ── the nightly picture ──
  process.env.X_API_KEY = 'x';
  const { nightPass, nightVariant, nightId, ukEvening, xPass } = require('./postInplayFlags');
  const files = [];
  client.postWebhookFiles.calls = files;
  const night = (n, over = {}) => {
    const kick = '2026-12-29T19:45:00Z', ids = Array.from({ length: n }, (_, i) => `n${i}`);
    return { v_inplay_flag_outcomes: ids.map(id => flag('fav-trailing:home', 42, { match_id: id, home: 'Everton', away: 'Sunderland', posted_at: '2026-12-29T20:30:00Z' })),
      matches: ids.map((id, i) => ({ id, external_id: String(i), kickoff_at: kick, league: { name: 'Premier League', external_id: '39' } })), inplay_flag_x_posts: [], ...over };
  };
  const all = async ids => new Map(ids.map(id => [id, fixture(0, 2, '41a 70a')]));
  const oneLive = async ids => new Map(ids.map((id, i) => [id, i ? fixture(0, 2, '41a 70a') : fixture(0, 0, '', { fixture: { status: { short: '2H' } } })]));
  const at = hhmm => Date.parse(`2026-12-29T${hhmm}:00Z`);

  let ndb = fakeDb(night(10));
  assert.strictEqual(await nightPass(ndb, 'hook', { now: at('21:50'), getFixtures: async () => assert.fail('too early') }), 0);
  assert.strictEqual(await nightPass(ndb, 'hook', { now: at('22:20'), getFixtures: oneLive }), 0);
  assert.strictEqual(files.length, 0);
  assert.strictEqual(await nightPass(ndb, 'hook', { now: at('22:20'), getFixtures: all }), 1);
  assert.strictEqual(files[0].length, 2);                                    // ten games, two pages
  assert.strictEqual(await nightPass(ndb, 'hook', { now: at('22:23'), getFixtures: async () => assert.fail('again') }), 0);
  assert.deepStrictEqual(ndb.writes[0], ['insert', 'inplay_flag_x_posts', { match_id: nightId('2026-12-29'), flag_key: 'night:discord', skeleton: null }]);
  ok('one picture a night on Discord, once every flagged game is over');

  ndb = fakeDb(night(5));
  assert.strictEqual(await nightPass(ndb, 'hook', { now: at('23:35'), getFixtures: oneLive }), 1);
  assert.strictEqual(await nightPass(fakeDb(night(2)), 'hook', { now: at('23:35'), getFixtures: all }), 0);
  ok('at 23:30 it goes without a game still running, and never for fewer than three');

  const days = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 11, 30 + i)).toISOString().slice(0, 10));
  days.slice(1).forEach((d, i) => assert.notStrictEqual(nightVariant(d), nightVariant(days[i])));
  for (let i = 0; i < 7; i++) assert.notStrictEqual(nightVariant(days[i]), nightVariant(days[i + 7]));
  assert.strictEqual(ukEvening(Date.parse('2026-12-30T00:40:00Z')).date, '2026-12-29');
  assert.match(nightId('2026-12-30'), /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  ok('the two versions alternate, and each gets every weekday in a fortnight');

  // Four live flags already out today: the last two places are kept for follow-ups.
  const lines = []; const log = console.log; console.log = m => lines.push(m);
  const rowsToday = Array.from({ length: 4 }, (_, i) => ({ match_id: `l${i}`, flag_key: 'fav-trailing:home', posted_at: new Date().toISOString() }));
  await xPass(fakeDb({ inplay_flag_x_posts: [...rowsToday, { match_id: 'q', flag_key: 'night:discord', posted_at: new Date().toISOString() }], matches: [] }), []);
  console.log = log;
  assert(lines.some(l => l.includes('live cap 4/4, 4/6 today')), lines.join());
  ok('live flags leave two of the six daily X posts for follow-ups');

  const png = await flagResultCard(redM, redF, 'Everton lost it with ten men.', resultStory(redM, redF));
  assert.deepStrictEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1080, 1350]);
  ok('the card draws at 1080x1350');
  console.log(`\n${n} passed`);
})().catch(e => { console.error(e); process.exit(1); });
