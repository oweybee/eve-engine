'use strict';

/**
 * lib/inplayFlagsX — which in-play flags also go to X, and how a post reads.
 *
 * Discord #in-play gets every flag. X gets a narrow public subset, because X
 * is a public timeline under automation rules and every post is paid for:
 *
 *   - Only the two ALERT kinds, red card and favourite behind. Pressure,
 *     goals-due and drift are interpretive; on a public feed they read as
 *     nudges, which is the line the 9 Oct in-play ruling draws.
 *   - A red card only when the team that got it is LEADING (owner, 23 Oct
 *     2026). A side already level or behind going down to ten is not news on
 *     the timeline. Needs the match row; without it a red card is refused.
 *     Discord #in-play still gets every red card.
 *   - Only big competitions, matched by API-Football league id, never by name:
 *     "Premier League" is England AND Russia, "Serie A" is Italy AND Brazil,
 *     "Bundesliga" is Germany AND Austria in our own leagues table.
 *   - No link in the text. X charges a link surcharge per post and suppresses
 *     link posts; the card already carries maxedge.live.
 *
 * ── PHRASING ROTATES, ON PURPOSE ────────────────────────────────────────────
 * X prohibits "duplicative or substantially similar posts". lib/xGuard refuses
 * a post whose skeleton (numbers, names and URLs stripped) went out inside the
 * last X_SIMILARITY_WINDOW posts. There are six frames here, more than the
 * window of four, so a free frame always exists. Fewer frames than the window
 * deadlocks the channel silently.
 *
 * Facts only, the same contract as lib/inplayFlags: score, clock, the flag's
 * own sentence. No price, no probability, no selection, no word telling anyone
 * to bet. assertClean refuses the post rather than softening it.
 */

const { assertClean } = require('./discordCompose');
const { tag } = require('./utm');

const X_FOOTER = '18+ | GamCare 0808 8020 133 | Live match facts, not advice';

/**
 * API-Football ids. England: Premier League 39, Championship 40, League One 41,
 * League Two 42. Europe: La Liga 140, Serie A 135, Bundesliga 78, Ligue 1 61,
 * Eredivisie 88, Primeira Liga 94, Belgian Pro League 144, Scottish
 * Premiership 179. UEFA: Champions League 2, Europa League 3.
 * Widened on 11 Oct 2026 (owner): the first nine produced about three posts
 * on a full Saturday, well under the daily cap.
 */
const DEFAULT_LEAGUES = ['39', '40', '41', '42', '140', '135', '78', '61', '88', '94', '144', '179', '2', '3'];
const X_KINDS = new Set(['red-card', 'fav-trailing']);

function leaguesFrom(env = process.env) {
  const raw = String(env.X_INPLAY_LEAGUES ?? '').trim();
  if (!raw) return new Set(DEFAULT_LEAGUES);
  return new Set(raw.split(',').map(s => s.trim()).filter(Boolean));
}

/** Is the flagged side ahead on the scoreboard right now? */
function sideLeading(match, side) {
  if (!match || (side !== 'home' && side !== 'away')) return false;
  const h = Number(match.homeGoals), a = Number(match.awayGoals);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return false;
  return side === 'home' ? h > a : a > h;
}

/**
 * Does this flag go to X? leagueExt is the match's API-Football league id,
 * match the tracker row (needed for the red-card rule).
 */
function xEligible(flag, leagueExt, leagues = leaguesFrom(), match = null) {
  if (!flag || !X_KINDS.has(flag.kind)) return false;
  if (leagueExt == null || !leagues.has(String(leagueExt))) return false;
  if (flag.kind === 'red-card' && !sideLeading(match, flag.side)) return false;
  return true;
}

const clock = m => (m.period === 'HT' ? 'half-time' : m.minute != null ? `${m.minute}'` : 'live');
const scoreLine = m => `${m.homeTeam} ${m.homeGoals}-${m.awayGoals} ${m.awayTeam}`;
const sentence = s => String(s ?? '').trim().replace(/\s+/g, ' ');

/** Six frames. Each has a different shape once names and numbers are removed. */
const FRAMES = [
  (m, f) => `${f.title}, ${clock(m)}.\n\n${scoreLine(m)}\n${sentence(f.detail)}`,
  (m, f) => `${scoreLine(m)}, ${clock(m)}\n\n${sentence(f.detail)}\n\nFrom the live tracker, facts only.`,
  (m, f) => `In play at ${clock(m)}: ${scoreLine(m)}.\n\n${sentence(f.detail)}`,
  (m, f) => `${m.league ?? 'Live'} flag.\n\n${sentence(f.detail)}\n\nScore right now: ${scoreLine(m)}.`,
  (m, f) => `Live tracker just raised this one.\n\n${scoreLine(m)} (${clock(m)})\n${sentence(f.detail)}`,
  (m, f) => `${sentence(f.detail)}\n\nAs it stands, ${clock(m)}: ${scoreLine(m)}. The full card is below.`,
];

/** The text for frame i (wraps), with the footer. Throws ComposeRefusal if unclean. */
function xFlagText(match, flag, i = 0) {
  const frame = FRAMES[((i % FRAMES.length) + FRAMES.length) % FRAMES.length];
  const text = `${frame(match, flag)}\n\n${X_FOOTER}`;
  assertClean({ text }, 'xFlagText');
  return text;
}

/** The self-reply under an X post: the live match page, tagged. No footer (house rule for link replies). */
function xLinkReply(match) {
  return `${match.homeTeam} v ${match.awayTeam}, live: ${tag(`https://maxedge.live/match/${match.id}`, 'x', 'inplay-flag')}`;
}

module.exports = { xEligible, sideLeading, xFlagText, xLinkReply, leaguesFrom, FRAMES, X_FOOTER, DEFAULT_LEAGUES, X_KINDS };
