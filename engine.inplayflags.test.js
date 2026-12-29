'use strict';
// lib/inplayFlags — which tracker flags are new, and what a post may say.

const assert = require('assert');
const { flagKey, postable, worthPosting, newFlags, flagPost, withCard, MAX_FLAGS_PER_MATCH, LATEST_MINUTE } = require('./lib/inplayFlags');
const { teamMark } = require('./lib/discordCards');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`ok ${n} ${name}`); };

const flag = (kind, side, extra = {}) => ({ kind, side, tone: 'alert', title: 'Red card', detail: 'Something happened.', ...extra });
const match = (over = {}) => ({
  id: '11111111-1111-1111-1111-111111111111', homeTeam: 'Arsenal', awayTeam: 'Chelsea', league: 'Premier League',
  minute: 34, period: '1H', homeGoals: 0, awayGoals: 1, flags: [], ...over,
});

t('the same flag re-read is the same key; a second red is a new one', () => {
  assert.strictEqual(flagKey(flag('pressure', 'home')), 'pressure:home');
  assert.strictEqual(flagKey(flag('goals-due', null)), 'goals-due:match');
  assert.strictEqual(flagKey(flag('red-card', 'away')), 'red-card:away:1');
  assert.strictEqual(flagKey(flag('red-card', 'away', { title: '2 red cards' })), 'red-card:away:2');
  // "Favourite behind early" becoming "Favourite behind" is not a new event
  assert.strictEqual(flagKey(flag('fav-trailing', 'home', { title: 'Favourite behind early' })),
    flagKey(flag('fav-trailing', 'home', { title: 'Favourite behind' })));
});

t('a finished or late match posts nothing', () => {
  assert(postable(match()));
  assert(postable(match({ period: 'HT', minute: 45 })));
  assert(!postable(match({ period: 'FT' })));
  assert(!postable(match({ minute: LATEST_MINUTE + 1 })));
  assert(!postable({ minute: 10 }));
});

t('only flags the ledger has not seen are new', () => {
  const m = match({ flags: [flag('red-card', 'away'), flag('pressure', 'home')] });
  const posted = new Map([[m.id, new Set(['red-card:away:1'])]]);
  const out = newFlags([m], posted);
  assert.deepStrictEqual(out.map(x => x.key), ['pressure:home']);
});

t('a busy match is capped', () => {
  const kinds = ['red-card', 'fav-trailing', 'pressure', 'goals-due', 'drift'];
  const m = match({ flags: kinds.map(k => flag(k, k === 'goals-due' ? null : 'home')) });
  assert.strictEqual(newFlags([m], new Map()).length, MAX_FLAGS_PER_MATCH);
  const full = new Map([[m.id, new Set(['a', 'b', 'c', 'd'])]]);
  assert.strictEqual(newFlags([m], full).length, 0);
});

t('a post carries the score, the clock and the flag sentence, and links the match', () => {
  const m = match();
  const p = flagPost(m, flag('red-card', 'away', { detail: 'R. James sent off (34\'). Chelsea down to 10 men.' }));
  const e = p.embeds[0];
  assert(e.description.includes('Arsenal 0-1 Chelsea'));
  assert(e.description.includes("34'"));
  assert(e.description.includes('R. James sent off'));
  assert.strictEqual(e.url, `https://maxedge.live/match/${m.id}?utm_source=discord&utm_medium=organic&utm_campaign=inplay-flag`);
  assert(e.footer.text.includes('18+'));
  assert(e.footer.text.includes('not tips'));
  assert.deepStrictEqual(p.allowed_mentions, { parse: [] });
});

t('a post never names a price, a stake or a pick', () => {
  const p = flagPost(match(), flag('pressure', 'home', { detail: 'Arsenal: 6 shots on target to 1, still behind at 0–1.' }));
  const e = p.embeds[0];
  // The brand's address (maxedge.live, also in the footer) is not an "edge" claim, so it is removed first.
  const s = `${e.title} ${e.description} ${e.footer.text}`.toLowerCase().replace(/maxedge\.live\S*/g, '');
  for (const w of ['bet now', 'back ', 'stake', 'edge', 'value', 'odds']) assert(!s.includes(w), `post mentions "${w}"`);
});

t('banned words refuse the post rather than soften it', () => {
  assert.throws(() => flagPost(match(), flag('pressure', 'home', { detail: 'A guaranteed goal is coming.' })));
});


t('the card rides as the embed image and the text survives', () => {
  const p = withCard(flagPost(match(), flag('red-card', 'away')), 'flag.png');
  assert.strictEqual(p.embeds[0].image.url, 'attachment://flag.png');
  assert(p.embeds[0].description.includes('Arsenal 0-1 Chelsea'));
  assert.deepStrictEqual(p.allowed_mentions, { parse: [] });
});

t('crests are replaced by a three-letter mark', () => {
  assert.strictEqual(teamMark('Tottenham'), 'TOT');
  assert.strictEqual(teamMark('Manchester United'), 'MU');
  assert.strictEqual(teamMark('Toronto FC'), 'TOR');
  assert.strictEqual(teamMark('CF Montreal'), 'MON');
  assert.strictEqual(teamMark(''), '?');
});

const { xEligible, xFlagText, FRAMES, DEFAULT_LEAGUES } = require('./lib/inplayFlagsX');
const { skeletonOf, mayPost } = require('./lib/xGuard');

t('X takes only alert flags from listed leagues, matched by id', () => {
  const L = new Set(DEFAULT_LEAGUES);
  const m = match();   // Arsenal 0-1 Chelsea: the away side leads
  assert(xEligible(flag('red-card', 'away'), '39', L, m));
  assert(xEligible(flag('fav-trailing', 'home'), 39, L, m));
  assert(!xEligible(flag('pressure', 'home'), '39', L, m));
  assert(!xEligible(flag('goals-due', null), '39', L, m));
  assert(!xEligible(flag('red-card', 'away'), '235', L, m));   // Russian "Premier League"
  assert(!xEligible(flag('red-card', 'away'), '71', L, m));    // Brazilian "Serie A"
  assert(!xEligible(flag('red-card', 'away'), null, L, m));
});

t('X takes a red card only when the side that got it is leading', () => {
  const L = new Set(DEFAULT_LEAGUES);
  assert(xEligible(flag('red-card', 'home'), '39', L, match({ homeGoals: 2, awayGoals: 1 })));
  assert(!xEligible(flag('red-card', 'home'), '39', L, match({ homeGoals: 1, awayGoals: 1 })));   // level
  assert(!xEligible(flag('red-card', 'home'), '39', L, match({ homeGoals: 0, awayGoals: 1 })));   // behind
  assert(!xEligible(flag('red-card', 'away'), '39', L));                                          // no match row: refused
  assert(!xEligible(flag('red-card', null), '39', L, match()));
  // favourite-behind is unaffected by the scoreline rule
  assert(xEligible(flag('fav-trailing', 'home'), '39', L, match({ homeGoals: 0, awayGoals: 1 })));
});

t('X text: facts, footer, no link, and every frame a different shape', () => {
  const m = match({ minute: 78, homeGoals: 1, awayGoals: 0, homeTeam: 'Manchester United', awayTeam: 'Tottenham' });
  const f = flag('red-card', 'away', { detail: "Rodrigo Bentancur sent off (78'). Tottenham down to 10 men." });
  const shapes = new Set();
  for (let i = 0; i < FRAMES.length; i++) {
    const s = xFlagText(m, f, i);
    assert(s.endsWith('18+ | GamCare 0808 8020 133 | Live match facts, not advice'));
    assert(s.includes('Manchester United 1-0 Tottenham'));
    assert(!/https?:|maxedge\.live/i.test(s));
    assert(s.length <= 280, `frame ${i} is ${s.length} chars`);
    shapes.add(skeletonOf(s));
  }
  assert.strictEqual(shapes.size, FRAMES.length);
  // More frames than the guard's window, or the channel deadlocks.
  assert(FRAMES.length > 4);
});

t('the guard always finds a free frame after four posts', () => {
  const m = match(); const f = flag('fav-trailing', 'home', { detail: 'Arsenal were 60% to win before kick-off and trail 0-1.' });
  const recent = [0, 1, 2, 3].map(i => skeletonOf(xFlagText(m, f, i)));
  const env = { X_POSTING_ENABLED: '1', X_DAILY_CAP: '6' };
  const free = FRAMES.map((_, i) => mayPost({ text: xFlagText(m, f, i), recentSkeletons: recent, postedToday: 4, env }).ok);
  assert(free.filter(Boolean).length >= 2);
});

t('pressure posts up to 60 minutes, not after', () => {
  const f = flag('pressure', 'home');
  assert(worthPosting(match({ minute: 34 }), f));
  assert(worthPosting(match({ period: 'HT', minute: 45 }), f));
  assert(worthPosting(match({ period: '2H', minute: 60 }), f));
  assert(!worthPosting(match({ period: '2H', minute: 61 }), f));
  assert(!worthPosting(match({ period: 'ET', minute: 95 }), f));
});

t('favourite behind posts in the first half and at half-time only', () => {
  const f = flag('fav-trailing', 'home');
  assert(worthPosting(match({ period: '1H', minute: 12 }), f));
  assert(worthPosting(match({ period: 'HT', minute: 45 }), f));
  assert(!worthPosting(match({ period: '2H', minute: 47 }), f));
  assert(worthPosting(match({ period: null, minute: 40 }), f));
  assert(!worthPosting(match({ period: null, minute: 50 }), f));
});

t('a red card skips only when the 11 men were long odds before kick-off', () => {
  const f = flag('red-card', 'away');                       // away down to 10, home has 11
  assert(!worthPosting(match({ pre: { home: 0.20, draw: 0.25, away: 0.55 } }), f));
  assert(worthPosting(match({ pre: { home: 0.35, draw: 0.30, away: 0.35 } }), f));
  assert(worthPosting(match({ pre: { home: 0.70, draw: 0.20, away: 0.10 } }), f));
  assert(worthPosting(match({ pre: null }), f));              // no price: the fact still posts
});

t('goals expected and drift are not filtered', () => {
  assert(worthPosting(match({ period: '2H', minute: 70 }), flag('goals-due', null)));
  assert(worthPosting(match({ period: '2H', minute: 70 }), flag('drift', 'home')));
});

t('a filtered flag is not posted and does not use up the match cap', () => {
  const m = match({ period: '2H', minute: 70, flags: [flag('pressure', 'home'), flag('fav-trailing', 'home'), flag('goals-due', null)] });
  assert.deepStrictEqual(newFlags([m], new Map()).map(x => x.key), ['goals-due:match']);
});

const { settled, clockPossible, withoutStaleShots, readyToPost, SETTLE_MINUTES } = require('./lib/inplayFlags');
const goal = (side, minute, extra = {}) => ({ kind: 'goal', side, minute, elapsed: minute, extra: null, player: 'X', ...extra });

t('a goal that has just gone in holds the post; five minutes later it goes', () => {
  // Charlton 1-0 Southampton, 26 Dec 2026: goal 24', posted 25'.
  const m = match({ homeGoals: 1, awayGoals: 0, minute: 25, events: [goal('home', 24)], flags: [flag('fav-trailing', 'away')] });
  assert.strictEqual(readyToPost([m], new Map()).length, 0);
  assert.strictEqual(readyToPost([{ ...m, minute: 24 + SETTLE_MINUTES }], new Map()).length, 1);
});

t('with no goal event to time, the same score must be seen for five minutes', () => {
  const seen = new Map(); const m = match({ events: [] });
  assert(!settled(m, seen, 0));
  assert(!settled(m, seen, 4 * 60000));
  assert(settled(m, seen, 5 * 60000));
  assert(!settled({ ...m, awayGoals: 2 }, seen, 6 * 60000));   // a new goal restarts the wait
  assert(!settled(m, seen, 7 * 60000));                        // so does one taken back
});

t('0-0 never waits, and a first-half goal is settled once the second half starts', () => {
  assert(settled(match({ awayGoals: 0, events: [] })));
  assert(settled(match({ period: '2H', minute: 46, events: [goal('away', 47, { elapsed: 45, extra: 2 })] })));
  assert(!settled(match({ period: 'HT', minute: 45, events: [goal('away', 47, { elapsed: 45, extra: 2 })] })));
});

t('a clock ahead of real time is not believed', () => {
  const ko = '2026-12-29T19:45:00Z', at = min => Date.parse(ko) + min * 60000;
  assert(!clockPossible(match({ minute: 32 }), ko, at(2)));                       // Norwich v Charlton
  assert(!clockPossible(match({ minute: null, period: 'HT' }), ko, at(2)));
  assert(clockPossible(match({ minute: 32 }), ko, at(31)));
  assert(clockPossible(match({ minute: 45, period: 'HT' }), ko, at(47)));
  assert(clockPossible(match({ minute: 20 }), ko, at(60)));                       // late start
  assert(clockPossible(match({ minute: 32 }), null, at(2)));
});

t('no card can show a goal beside 0 shots on target', () => {
  const m = match({ homeGoals: 1, awayGoals: 0, flags: [flag('pressure', 'away'), flag('fav-trailing', 'away')],
    stats: { home: { shots: 1, shotsOn: 0, xg: 0.07, possession: 51 }, away: { shots: 4, shotsOn: 2, xg: 0.44, possession: 49 } } });
  const out = withoutStaleShots(m);
  assert.strictEqual(out.stats.home.shotsOn, null);
  assert.strictEqual(out.stats.away.xg, null);
  assert.strictEqual(out.stats.home.possession, 51);
  assert.deepStrictEqual(out.flags.map(f => f.kind), ['fav-trailing']);
  // an own goal really can come with 0 on target
  const og = { ...m, events: [goal('home', 20, { ownGoal: true })] };
  assert.strictEqual(withoutStaleShots(og).stats.home.shotsOn, 0);
});

// ── the card, the history line and the copy fixes (28 Dec 2026) ─────────────
const { cleanMatch, plainDashes, clubDisplay } = require('./lib/flagText');
const { STRUCK_OFF, tally, historyFor, loadHistory, periodOf, MIN_GAMES } = require('./lib/flagHistory');
const { flagCard, headline } = require('./lib/flagCard');
const { xLinkReply } = require('./lib/inplayFlagsX');

t('names are not shouted and no dash but a hyphen survives', () => {
  assert.strictEqual(clubDisplay('GIL Vicente'), 'Gil Vicente');
  assert.strictEqual(clubDisplay('PSV Eindhoven'), 'PSV Eindhoven');
  const m = cleanMatch(match({ homeTeam: 'GIL Vicente', flags: [flag('pressure', 'home', { detail: 'GIL Vicente: 4 shots, still level at 1–1.' })] }));
  assert.strictEqual(m.flags[0].detail, 'Gil Vicente: 4 shots, still level at 1-1.');
  assert(!/[–—]/.test(plainDashes('0–0 at 30 — so far')));
});

const graded = (kind, minute, outcome, n) => Array.from({ length: n }, () => ({ kind, est_minute: minute, outcome }));
t('history counts finished games from the same part of the match only', () => {
  const table = tally([...graded('pressure', 30, 'yes', 40), ...graded('pressure', 40, 'no', 20),
    ...graded('pressure', 30, 'pending', 9), ...graded('pressure', 30, 'void', 9), ...graded('pressure', 70, 'no', 80)]);
  const got = historyFor(table, match({ minute: 44 }), flag('pressure', 'home'));
  assert.deepStrictEqual([got.yes, got.n], [40, 60]);
  assert.strictEqual(historyFor(table, match({ minute: 70, period: '2H' }), flag('pressure', 'home')).n, 80);
  // first-half stoppage time is still the first half
  assert.strictEqual(periodOf(47, '1H'), '1H');
  assert.strictEqual(periodOf(46, '2H'), '46-60');
});

t('a flag raised on a struck-off goal is not counted as a comeback', () => {
  const [gone] = STRUCK_OFF;
  assert.strictEqual(STRUCK_OFF.size, 23);
  const rows = [...graded('fav-trailing', 20, 'yes', 50), { kind: 'fav-trailing', est_minute: 20, outcome: 'yes', match_id: gone },
    { kind: 'goals-due', est_minute: 30, outcome: 'yes', match_id: gone }];
  assert.deepStrictEqual(tally(rows).get('fav-trailing|1H'), { yes: 50, n: 50 });
  assert.deepStrictEqual(tally(rows).get('goals-due|1H'), { yes: 1, n: 1 });
});

t('too few games, an unknown flag or no table says nothing', () => {
  const table = tally(graded('red-card', 30, 'yes', MIN_GAMES - 1));
  assert.strictEqual(historyFor(table, match(), flag('red-card', 'home')), null);
  assert.strictEqual(historyFor(table, match(), flag('drift', 'home')), null);
  assert.strictEqual(historyFor(null, match(), flag('pressure', 'home')), null);
});

t('no history or headline tells anyone what to do', () => {
  const table = tally(['fav-trailing', 'pressure', 'red-card', 'goals-due'].flatMap(k => graded(k, 30, 'yes', 60)));
  for (const k of ['fav-trailing', 'pressure', 'red-card', 'goals-due']) {
    const f = flag(k, k === 'goals-due' ? null : 'home', { detail: 'x' }), m = match({ preGoals: 3.1 });
    const hist = historyFor(table, m, f);
    const words = `${headline(m, f, { home: 'Arsenal', away: 'Chelsea' })} ${hist.question} ${hist.answer}`.toLowerCase();
    for (const banned of ['bet', 'value', 'edge', 'pick', 'will score', 'odds']) assert(!new RegExp(`\\b${banned}\\b`).test(words), `${k}: ${banned}`);
    assert(!/[–—]/.test(words));
    assert(flagPost(m, f, hist).embeds[0].description.includes('60 of 60'));
  }
});

t('the headline follows the score', () => {
  const names = { home: 'Arsenal', away: 'Chelsea' };
  assert.strictEqual(headline(match({ awayGoals: 0 }), flag('pressure', 'home'), names), 'All Arsenal. Still 0-0.');
  assert.strictEqual(headline(match(), flag('pressure', 'home'), names), 'All Arsenal. Still behind.');
  assert.strictEqual(headline(match(), flag('red-card', 'away'), names), 'Chelsea lead with ten men and 56 minutes left.');
  assert.strictEqual(headline(match({ events: [{ kind: 'red', side: 'home' }, { kind: 'red', side: 'home' }] }), flag('red-card', 'home'), names),
    'Arsenal trail with nine men and 56 minutes left.');
});

t('the X link reply goes to the match page and says where it came from', () => {
  const s = xLinkReply(match());
  assert(s.includes('/match/11111111-1111-1111-1111-111111111111?utm_source=x&utm_medium=organic&utm_campaign=inplay-flag'));
});

(async () => {
  const png = buf => buf.subarray(1, 4).toString() === 'PNG' && [buf.readUInt32BE(16), buf.readUInt32BE(20)].join('x') === '1080x1350';
  for (const k of ['fav-trailing', 'pressure', 'red-card', 'goals-due', 'drift']) {
    // Every figure missing: the card still draws, from the sentence alone.
    assert(png(await flagCard(match({ league: null }), flag(k, k === 'goals-due' ? null : 'home'))), k);
  }
  n++; console.log(`ok ${n} every flag draws a 1080x1350 card, even with no figures behind it`);
  assert.strictEqual((await loadHistory({ from: () => ({ select() { return this; }, order() { return this; }, range: async () => ({ error: { message: 'down' } }) }) })).size, 0);
  n++; console.log(`ok ${n} a failed history read posts without the line`);
  console.log(`\n${n} passed`);
})().catch(e => { console.error(e); process.exit(1); });
