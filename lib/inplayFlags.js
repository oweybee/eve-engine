'use strict';

/**
 * lib/inplayFlags — turning the /in-play tracker's flags into Discord posts.
 *
 * ── THE RULES ARE NOT HERE ──────────────────────────────────────────────────
 *
 * Whether a match deserves a flag is decided once, in eve-frontend
 * lib/inplayTracker (favourite behind, red card, one-way pressure, goals
 * expected none yet, favourite drifting). postInplayFlags.js reads the site's
 * own /api/inplay and posts what it already says, so the channel and the page
 * cannot disagree. This module only decides WHICH flags are new and how a post
 * reads.
 *
 * ── FACTS, NOT PICKS ────────────────────────────────────────────────────────
 *
 * The in-play ruling (9 Oct) is "show the live state, do not show in-play
 * opportunities". A post carries the score, the clock and the flag's own
 * sentence. No price, no edge, no stake, no selection, and no word telling
 * anyone to bet. assertClean refuses the post rather than softening it.
 */

const { assertClean, FOOTER } = require('./discordCompose');

const SITE = 'https://maxedge.live';
const { tag } = require('./utm');
const ALERT_COLOUR = 0xE5484D;     // red card, favourite behind
const WATCH_COLOUR = 0xF5A524;     // pressure, goals expected, drift

/** No flag is posted this late: there is nothing left for a reader to watch. */
const LATEST_MINUTE = 85;
/** A busy match should not fill the channel. */
const MAX_FLAGS_PER_MATCH = 4;

/*
 * ── WHICH FLAGS ARE WORTH A POST ─────────────────────────────────────────────
 *
 * The /in-play page shows every flag. The channel is pickier: these cut-offs
 * come from grading every flag posted 10 to 27 Oct against the final result
 * (Supabase v_inplay_flag_outcomes, 826 flags). Each held in both halves of
 * that window. Follow-through went from about 62% to about 74% for roughly
 * 30% fewer posts.
 *   pressure      busier side scored after the post: 75% to 45', 53% 46-60', 35% after
 *   fav-trailing  favourite avoided defeat: 64% in the first half, 32-39% after
 *   red-card      11 men outscored the 10 after the red: 38% when the 11 men
 *                 were under 35% to win before kick-off, 67-80% otherwise
 * Goals expected, none yet already followed through 92% and is unchanged.
 * A higher hit rate is not an edge: time left is priced too. Revisit these
 * against the live price once it is captured reliably.
 */
const PRESSURE_LATEST_MINUTE = 60;
const FAV_TRAILING_PERIODS = ['1H', 'HT'];
const RED_CARD_MIN_OPP_PRE = 0.35;
const LATE_PERIODS = ['ET', 'BT', 'P'];

const ICON = {
  'red-card': '🟥',
  'fav-trailing': '⚠️',
  pressure: '📈',
  'goals-due': '⏱️',
  drift: '📉',
};

/**
 * The ledger key for one flag. Kind plus side, so the same flag read again on
 * the next poll is not a new post. A red card also keys on its count, so a
 * second red on the same side IS a new post.
 */
function flagKey(flag) {
  const side = flag.side ?? 'match';
  if (flag.kind === 'red-card') {
    const n = /^(\d+) red cards/.exec(flag.title ?? '');
    return `red-card:${side}:${n ? n[1] : 1}`;
  }
  return `${flag.kind}:${side}`;
}

/** Is the match at a point where a new post still makes sense? */
function postable(match) {
  if (!match || typeof match.id !== 'string') return false;
  if (['FT', 'AET', 'PEN'].includes(match.period)) return false;
  if (match.minute != null && match.minute > LATEST_MINUTE) return false;
  return true;
}

/*
 * ── A POST WAITS UNTIL THE GOAL HAS STOOD ────────────────────────────────────
 *
 * The score changes the instant a goal is given, and a post fired then was
 * wrong in two ways (26 Dec 2026):
 *   - the shot counts still described the minute before the goal, so cards read
 *     "Charlton 1-0, on target 0";
 *   - the goal could be taken back. 6 of 184 favourite-behind posts on X were
 *     about a goal that never stood (Chelsea 0-1 Man Utd, 31 Oct).
 * Of 328 goals reversed since the live record began, 231 had gone inside three
 * minutes, 293 inside five. So five minutes, then it posts.
 */
const SETTLE_MINUTES = 5;

const scoreKey = m => `${m.homeGoals}-${m.awayGoals}`;

/**
 * Has the latest goal or red card stood for SETTLE_MINUTES?
 *
 * Read off the match clock when the events account for every goal. Otherwise
 * (no events for this league, or the clock is parked in stoppage time) by how
 * long this run has seen the same score: `seen` is Map<matchId, {key, since}>,
 * kept by the caller across passes.
 */
function settled(match, seen = new Map(), now = Date.now()) {
  const goals = Number(match.homeGoals) + Number(match.awayGoals);
  const events = Array.isArray(match.events) ? match.events : [];
  const reds = events.filter(e => e.kind === 'red').length;
  const key = `${scoreKey(match)}:${reds}`;
  const prev = seen.get(match.id);
  if (!prev || prev.key !== key) seen.set(match.id, { key, since: now });

  if (goals === 0 && events.length === 0) return true;
  if (now - seen.get(match.id).since >= SETTLE_MINUTES * 60000) return true;
  if (events.filter(e => e.kind === 'goal').length !== goals) return false;
  if (match.minute == null) return false;
  return events.every(e => {
    const at = e.elapsed ?? e.minute;
    if (at == null) return false;
    if (match.period === '2H' && at <= 45) return true;      // half-time has passed since
    return match.minute - (e.minute ?? at) >= SETTLE_MINUTES;
  });
}

/** More goals than shots on target (own goals aside): the counts predate the goal. */
function statsBehindScore(match) {
  if (!match.stats) return false;
  return ['home', 'away'].some(side => {
    const on = match.stats[side]?.shotsOn;
    if (on == null) return false;
    const own = (match.events ?? []).filter(e => e.kind === 'goal' && e.side === side && e.ownGoal).length;
    return Number(side === 'home' ? match.homeGoals : match.awayGoals) - own > on;
  });
}

/**
 * The site already strips stale shot counts (eve-frontend lib/inplayTracker).
 * This is the last check before a card is drawn, so no path can post a goal
 * beside 0 on target. The pressure flag is built from those counts, so it goes too.
 */
function withoutStaleShots(match) {
  if (!statsBehindScore(match)) return match;
  const strip = s => (s ? { ...s, shots: null, shotsOn: null, xg: null } : s);
  return {
    ...match,
    stats: { home: strip(match.stats.home), away: strip(match.stats.away) },
    flags: (match.flags ?? []).filter(f => f.kind !== 'pressure'),
  };
}

/** The tracker rows fit to post from: score settled, no stale shot counts. */
function readyToPost(tracker, seen, now = Date.now()) {
  return (tracker ?? []).filter(m => settled(m, seen, now)).map(withoutStaleShots);
}

/**
 * Can the match clock be right? The live feed can jump: on 29 Dec 2026 Norwich v
 * Charlton read as half an hour gone two minutes after kick-off, and a "goals
 * expected, none yet" flag went out on it. A clock ahead of real time by more
 * than CLOCK_SLACK minutes is wrong. Behind is normal (late starts, half-time).
 */
const CLOCK_SLACK = 5;
function clockPossible(match, kickoffAt, now = Date.now()) {
  const ko = Date.parse(kickoffAt ?? '');
  if (!Number.isFinite(ko)) return true;                 // no kick-off time to judge by
  const claimed = Math.max(match.minute ?? 0, ['HT', '2H'].includes(match.period) ? 45 : 0);
  return claimed <= (now - ko) / 60000 + CLOCK_SLACK;
}

/** Does this flag clear the channel's bar for this match? See the note above. */
function worthPosting(match, flag) {
  if (!flag) return false;
  const minute = match.minute;
  const period = match.period;
  if (flag.kind === 'pressure') {
    if (LATE_PERIODS.includes(period)) return false;
    return minute == null || minute <= PRESSURE_LATEST_MINUTE;
  }
  if (flag.kind === 'fav-trailing') {
    if (period) return FAV_TRAILING_PERIODS.includes(period);
    return minute != null && minute <= 45;
  }
  if (flag.kind === 'red-card') {
    const opp = flag.side === 'home' ? 'away' : flag.side === 'away' ? 'home' : null;
    const p = opp && match.pre ? match.pre[opp] : null;
    // No pre-match price: nothing to judge by, so the fact still posts.
    return !Number.isFinite(p) || p >= RED_CARD_MIN_OPP_PRE;
  }
  return true;
}

/**
 * The flags still to post, given what the ledger already holds.
 *   tracker  the /api/inplay `tracker` array
 *   posted   Map<matchId, Set<flagKey>> from inplay_flag_posts
 */
function newFlags(tracker, posted) {
  const out = [];
  for (const m of tracker ?? []) {
    if (!postable(m)) continue;
    const done = posted.get(m.id) ?? new Set();
    let room = MAX_FLAGS_PER_MATCH - done.size;
    for (const f of m.flags ?? []) {
      if (room <= 0) break;
      const key = flagKey(f);
      if (done.has(key)) continue;
      if (!worthPosting(m, f)) continue;
      out.push({ match: m, flag: f, key });
      room--;
    }
  }
  return out;
}

function clock(m) {
  if (m.period === 'HT') return 'HT';
  return m.minute != null ? `${m.minute}'` : 'Live';
}

/** One Discord post for one flag. */
function flagPost(match, flag, history = null) {
  const score = `${match.homeGoals}-${match.awayGoals}`;
  const url = tag(`${SITE}/match/${match.id}`, 'discord', 'inplay-flag');
  const payload = {
    embeds: [{
      title: `${ICON[flag.kind] ?? '•'} ${flag.title}`,
      url,
      description: `**${match.homeTeam} ${score} ${match.awayTeam}** · ${clock(match)}` +
        `${match.league ? ` · ${match.league}` : ''}\n${flag.detail}` +
        `${history ? `\n\n**${history.question}** ${history.answer.replace(/\.$/, '')}: ${history.yes} of ${history.n}.` : ''}` +
        `\n\n[Follow this match live](${url})`,
      color: flag.tone === 'alert' ? ALERT_COLOUR : WATCH_COLOUR,
      footer: { text: `Live match facts, not tips. ${FOOTER}` },
    }],
    allowed_mentions: { parse: [] },
  };
  return assertClean(payload, 'flagPost');
}

/**
 * The same post with the card attached as the embed image. The embed
 * text stays, so the post still reads (and searches) without the picture.
 */
function withCard(payload, filename) {
  const [e, ...rest] = payload.embeds;
  return { ...payload, embeds: [{ ...e, image: { url: `attachment://${filename}` } }, ...rest] };
}

module.exports = {
  clockPossible, settled, statsBehindScore, withoutStaleShots, readyToPost, SETTLE_MINUTES,
  flagKey, postable, worthPosting, newFlags, flagPost, withCard,
  LATEST_MINUTE, MAX_FLAGS_PER_MATCH,
  PRESSURE_LATEST_MINUTE, FAV_TRAILING_PERIODS, RED_CARD_MIN_OPP_PRE,
};
