'use strict';

/**
 * lib/flagResult — how a flagged match ended (owner, 29 Dec 2026).
 *
 * A flag raises a question ("the favourite is behind, do they get back into
 * it?") and until now we never said what happened. At full time this grades the
 * flag and writes the follow-up post.
 *
 * ── HITS AND MISSES ALIKE ───────────────────────────────────────────────────
 * Nothing here chooses by outcome. Which flag stands for a match is decided by
 * its KIND, and which match goes to X by its LEAGUE, both fixed before the
 * result is looked at. A follow-up that only appears when the flag came good is
 * a winners-only feed (house rule: never post winners only).
 *
 * ── THE SAME GRADE AS THE COUNT ─────────────────────────────────────────────
 * The rules mirror public.v_inplay_flag_outcomes, which feeds the count on the
 * card and the next-day recap. A match this cannot grade safely gets no post.
 *
 * PURE. postInplayFlags.js does the reading and the posting.
 */

const { assertClean, FOOTER } = require('./discordCompose');
const { X_FOOTER } = require('./inplayFlagsX');
const { clubDisplay } = require('./flagText');
const { accentFor, KICKER } = require('./flagCard');
const { tag } = require('./utm');

/** One follow-up per match: the flag with the clearest question speaks for it. */
const KIND_ORDER = ['fav-trailing', 'red-card', 'pressure', 'goals-due'];
/** The results feed counts whole matches only; a shootout or extra time is not graded. */
const GRADED_STATUS = 'FT';
const MEN = { 10: 'ten', 9: 'nine', 8: 'eight', 7: 'seven' };

const other = s => (s === 'home' ? 'away' : 'home');

/** The flag that speaks for a match. rows: v_inplay_flag_outcomes rows for one match. */
function mainFlag(rows) {
  return [...(rows ?? [])].filter(r => KIND_ORDER.includes(r.kind) && r.est_minute != null)
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
      || Number(a.est_minute) - Number(b.est_minute))[0] ?? null;
}

const lineupFor = (fx, side) => (fx.lineups ?? []).find(l => l?.team?.id != null && l.team.id === fx.teams?.[side]?.id) ?? null;

/**
 * API-Football `/fixtures?ids=` object -> the finished match, or null when it is
 * not finished, or when its goals do not add up to its score (the events are
 * still catching up: ask again on the next pass).
 *
 * A card to a manager is filed exactly like a card to a player, so a red counts
 * only for someone in that team's squad, once each (Barnsley, 19 Dec 2026).
 */
function finishedMatch(fx, row = {}) {
  if (fx?.fixture?.status?.short !== GRADED_STATUS) return null;
  const homeGoals = fx.goals?.home, awayGoals = fx.goals?.away;
  if (!Number.isInteger(homeGoals) || !Number.isInteger(awayGoals)) return null;
  const events = [], sentOff = new Set();
  for (const e of fx.events ?? []) {
    const side = e?.team?.id === fx.teams?.home?.id ? 'home' : e?.team?.id === fx.teams?.away?.id ? 'away' : null;
    const minute = e?.time?.elapsed;
    if (!side || !Number.isInteger(minute)) continue;
    const extra = Number(e.time.extra) || 0;
    const at = { side, minute, clock: minute + extra, label: extra ? `${minute}+${extra}'` : `${minute}'` };
    if (e.type === 'Goal' && e.detail !== 'Missed Penalty') events.push({ ...at, kind: 'goal' });
    if (e.type === 'Card' && e.detail === 'Red Card') {
      const l = lineupFor(fx, side), id = e.player?.id ?? null;
      const squad = l ? [...(l.startXI ?? []), ...(l.substitutes ?? [])].map(p => p?.player?.id) : [];
      if (squad.length && !squad.includes(id)) continue;
      const who = `${side}:${id ?? e.player?.name}`;
      if (sentOff.has(who)) continue;
      sentOff.add(who);
      events.push({ ...at, kind: 'red' });
    }
  }
  const goals = s => events.filter(e => e.kind === 'goal' && e.side === s).length;
  if (goals('home') !== homeGoals || goals('away') !== awayGoals) return null;
  const kit = s => { const c = lineupFor(fx, s)?.team?.colors?.player; return c?.primary ? c : null; };
  return { id: row.id, league: row.league ?? null, leagueExt: row.leagueExt ?? null,
    homeTeam: clubDisplay(row.home), awayTeam: clubDisplay(row.away), homeFeedName: row.home, awayFeedName: row.away, homeGoals, awayGoals, events,
    colors: { home: kit('home'), away: kit('away') } };
}

/** 'yes' | 'no' | 'level', or null when the flag turned out not to have happened. */
function grade(match, flag) {
  const { kind, side } = flag, minute = Number(flag.est_minute);
  const goals = match.events.filter(e => e.kind === 'goal');
  const final = s => (s === 'home' ? match.homeGoals : match.awayGoals);
  if (kind === 'goals-due') {
    if (minute < 25) return null;                        // raised on a wrong clock: the flag needs 30 minutes played
    if (goals.some(g => g.clock < minute - 1)) return null;
    return goals.length ? 'yes' : 'no';
  }
  if (kind === 'fav-trailing') {
    // The goal was struck off: the favourite was never behind.
    let lead = 0, behind = false;
    for (const g of goals) { if (g.clock > minute + 3) break; lead += g.side === side ? 1 : -1; if (lead < 0) behind = true; }
    if (!behind) return null;
    return final(side) >= final(other(side)) ? 'yes' : 'no';
  }
  if (kind === 'pressure') return final(side) > goals.filter(g => g.side === side && g.clock <= minute).length ? 'yes' : 'no';
  if (kind === 'red-card') {
    const nth = Number(String(flag.flag_key ?? '').split(':')[2]) || 1;
    let reds = 0, us = 0, them = 0;
    for (const e of match.events) {
      if (e.kind === 'red' && e.side === side) reds++;
      else if (e.kind === 'goal' && reds >= nth) { if (e.side === side) us++; else them++; }
    }
    if (reds < nth) return null;
    return them > us ? 'yes' : them === us ? 'level' : 'no';
  }
  return null;
}

/** What happened, in one line. */
function resultLine(match, flag, outcome) {
  const s = flag.side, name = s === 'home' ? match.homeTeam : match.awayTeam;
  const f = s === 'away' ? [match.awayGoals, match.homeGoals] : [match.homeGoals, match.awayGoals];
  const score = `${f[0]}-${f[1]}`;
  if (flag.kind === 'fav-trailing') {
    return f[0] > f[1] ? `${name} came back to win ${score}.` : f[0] === f[1] ? `${name} got back to ${score}.` : `${name} couldn't come back.`;
  }
  if (flag.kind === 'pressure') {
    // "Again" and "another" matter: a score of 1-1 beside "no goal" reads as a mistake.
    const had = match.events.some(e => e.kind === 'goal' && e.side === s && e.clock <= Number(flag.est_minute));
    if (outcome !== 'yes') return had ? `${name} didn't score again.` : `${name} never scored.`;
    return had ? `${name} scored again.` : `${name} got their goal.`;
  }
  if (flag.kind === 'red-card') {
    const men = MEN[Math.max(7, 11 - match.events.filter(e => e.kind === 'red' && e.side === s).length)];
    return f[0] > f[1] ? `${name} won it with ${men} men.` : f[0] === f[1] ? `${name} drew it with ${men} men.` : `${name} lost it with ${men} men.`;
  }
  const first = match.events.find(e => e.kind === 'goal');
  if (!first) return 'It finished 0-0.';
  return first.clock - Number(flag.est_minute) >= 10 ? `The first goal took until ${first.label}.` : `The first goal came on ${first.label}.`;
}

const listed = xs => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** The two steps on the card: what was true when we flagged it, and everything that came after. */
function resultStory(match, flag) {
  const minute = Number(flag.est_minute), s = flag.side, name = s === 'away' ? match.awayTeam : match.homeTeam;
  const goals = match.events.filter(e => e.kind === 'goal');
  let cut = goals.filter(g => g.clock <= minute).length;
  if (flag.kind === 'fav-trailing') {
    // The minute is an estimate, so the goal that raised the flag can sit just after it.
    const behind = n => goals.slice(0, n).reduce((d, g) => d + (g.side === s ? 1 : -1), 0) < 0;
    while (!behind(cut) && cut < goals.length && goals[cut].clock <= minute + 3) cut++;
    while (!behind(cut) && cut > 0) cut--;
  }
  if (flag.kind === 'goals-due') cut = 0;
  const n = side => goals.slice(0, cut).filter(g => g.side === side).length;
  const reds = match.events.filter(e => e.kind === 'red' && e.side === s).length;
  const then = {
    'fav-trailing': `${name} were favourites, but losing.`,
    pressure: `${name} were creating most of the chances.`,
    'red-card': `${name} were down to ${MEN[Math.max(7, 11 - Math.min(reds, Number(String(flag.flag_key).split(':')[2]) || 1))]} men.`,
    'goals-due': 'Goals were expected, but nobody had scored.',
  }[flag.kind];
  const later = goals.slice(cut);
  const after = ['home', 'away'].map(side => [side === 'home' ? match.homeTeam : match.awayTeam, later.filter(g => g.side === side).map(g => g.label)])
    .filter(([, at]) => at.length).map(([team, at]) => `${team} scored on ${listed(at)}.`);
  return { at: `${minute} mins`, then, scoreThen: `${n('home')}-${n('away')}`, after: after.length ? after : [cut ? 'No more goals.' : 'No goals.'] };
}

const scoreLine = m => `${m.homeTeam} ${m.homeGoals}-${m.awayGoals} ${m.awayTeam}`;
const flaggedAs = flag => `"${KICKER[flag.kind] ?? 'In-play flag'}"`;

/** The Discord follow-up. */
function resultPost(match, flag, line) {
  const story = resultStory(match, flag);
  const url = tag(`https://maxedge.live/match/${match.id}`, 'discord', 'inplay-ended');
  return assertClean({
    embeds: [{
      title: `How it ended: ${line}`, url,
      description: `**${scoreLine(match)}** · Full-time${match.league ? ` · ${match.league}` : ''}\n`
        + `**When we posted (${story.at}, ${story.scoreThen}):** ${story.then}\n**By full-time:** ${story.after.join(' ')}`
        + `\n\n[See the full match](${url})`,
      color: parseInt(accentFor(flag.kind).slice(1), 16),
      footer: { text: `Match facts, not tips. ${FOOTER}` },
    }],
    allowed_mentions: { parse: [] },
  }, 'resultPost');
}

/** Six frames, more than lib/xGuard's window, for the reason lib/inplayFlagsX gives. */
const RESULT_FRAMES = [
  (m, f, line) => `Full-time: ${scoreLine(m)}.\n\nWe flagged this one around ${f.est_minute}'. ${line}`,
  (m, f, line) => `How it ended.\n\n${line}\n\n${scoreLine(m)}, flagged live around ${f.est_minute}' as ${flaggedAs(f)}.`,
  (m, f, line) => `${line}\n\nWe raised ${flaggedAs(f)} around ${f.est_minute}' and it finished ${scoreLine(m)}.`,
  (m, f, line) => `Following up on an earlier flag.\n\n${scoreLine(m)} at the final whistle. ${line}`,
  (m, f, line) => `Remember this one? Flagged around ${f.est_minute}', done now.\n\n${line}\n${scoreLine(m)}`,
  (m, f, line) => `${scoreLine(m)}, and that is that.\n\n${line} The full story is below.`,
];

function xResultText(match, flag, line, i = 0) {
  const text = `${RESULT_FRAMES[((i % RESULT_FRAMES.length) + RESULT_FRAMES.length) % RESULT_FRAMES.length](match, flag, line)}\n\n${X_FOOTER}`;
  assertClean({ text }, 'xResultText');
  return text;
}

/** X order: the biggest league first (the order leagues are listed in), then the earlier flag. Never the outcome. */
const LEAGUE_RANK = ['2', '39', '3', '40', '140', '135', '78', '61', '41', '42', '179', '88', '94', '144'];
function byLeague(a, b) {
  const r = x => { const i = LEAGUE_RANK.indexOf(String(x.match.leagueExt)); return i < 0 ? 99 : i; };
  return r(a) - r(b) || String(a.flag.posted_at).localeCompare(String(b.flag.posted_at));
}

/** One line of the nightly picture (lib/flagNightCard): what we saw, what came after, tick or cross. */
function nightRow(match, flag, outcome) {
  const s = flag.side, name = s === 'away' ? match.awayTeam : match.homeTeam, at = `at ${flag.est_minute} mins`;
  const [us, them] = s === 'away' ? [match.awayGoals, match.homeGoals] : [match.homeGoals, match.awayGoals];
  const base = { match, flag, home: match.homeTeam, away: match.awayTeam, homeGoals: match.homeGoals, awayGoals: match.awayGoals, colors: match.colors };
  const say = (saw, after, good) => ({ ...base, saw, after, good });
  if (flag.kind === 'fav-trailing') return say(`${name} favourites, behind ${at}`, us > them ? 'Came back to win' : us === them ? 'Got a draw' : 'Lost anyway', us >= them);
  if (flag.kind === 'pressure') {
    const had = match.events.some(e => e.kind === 'goal' && e.side === s && e.clock <= Number(flag.est_minute));
    return outcome === 'yes' ? say(`${name} on top ${at}`, had ? 'Scored again' : 'Scored', true)
      : say(`${name} on top ${at}`, had ? "Didn't score again" : 'Never scored', false);
  }
  if (flag.kind === 'red-card') {
    const men = MEN[Math.max(7, 11 - (Number(String(flag.flag_key).split(':')[2]) || 1))];
    return say(`${name} down to ${men} ${at}`, us > them ? 'Still won' : us === them ? 'Got a draw' : 'Lost', us >= them);
  }
  return say(`0-0 ${at}, goals expected`, outcome === 'yes' ? 'Goals came' : 'Stayed 0-0', outcome === 'yes');
}

const rowText = r => `${r.home} ${r.homeGoals}-${r.awayGoals} ${r.away}: ${r.saw}. ${r.after}.`;

/** X text for the nightly picture. rows are already in league order: the first is the biggest game, not the best result. */
const NIGHT_FRAMES = [
  (rows) => `What happened next in ${rows.length} games we flagged live today.\n\n${rowText(rows[0])}`,
  (rows) => `${rowText(rows[0])}\n\nThat and ${rows.length - 1} more from today, right or wrong, below.`,
  (rows) => `We post what we notice during games. Here is how today's ${rows.length} turned out.\n\n${rowText(rows[0])}`,
  (rows) => `Today's live flags, checked against the final scores.\n\n${rowText(rows[0])}\n\n${rows.length} games in the picture.`,
  (rows) => `Ticks and crosses, both. ${rows.length} games we called out live today and how each one finished.\n\n${rowText(rows[0])}`,
  (rows) => `Did it turn round or not? ${rows.length} of today's games, one line each.\n\n${rowText(rows[0])}`,
];
function xNightText(rows, i = 0) {
  const text = `${NIGHT_FRAMES[((i % NIGHT_FRAMES.length) + NIGHT_FRAMES.length) % NIGHT_FRAMES.length](rows)}\n\n${X_FOOTER.replace('Live match', 'Match')}`;
  assertClean({ text }, 'xNightText');
  return text;
}

/** The Discord post: one embed per page, so every page shows at full size. */
function nightPost(rows, day, files) {
  const good = rows.filter(r => r.good).length;
  return assertClean({
    embeds: files.map((f, i) => ({
      ...(i === 0 ? { title: `What happened next: ${day}`, url: tag('https://maxedge.live/in-play', 'discord', 'inplay-night'),
        description: `${rows.length} games we flagged live today, and how they turned out: ${good} ticks, ${rows.length - good} crosses.` } : {}),
      color: 0x99EC72, image: { url: `attachment://${f}` },
      ...(i === files.length - 1 ? { footer: { text: `Match facts, not tips. ${FOOTER}` } } : {}),
    })),
    allowed_mentions: { parse: [] },
  }, 'nightPost');
}

module.exports = { nightRow, nightPost, xNightText, NIGHT_FRAMES, mainFlag, finishedMatch, grade, resultLine, resultStory, resultPost, xResultText, byLeague, RESULT_FRAMES, KIND_ORDER, LEAGUE_RANK };
