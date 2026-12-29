'use strict';

/** lib/flagText — small copy fixes shared by the in-play post text and its card. */

/**
 * The teams feed shouts any three-letter first word ("GIL Vicente", "RED Star").
 * Most of those ARE initials (AFC, PSV, AEK), so only the real words are listed.
 */
const SHOUTED = { GIL: 'Gil', RED: 'Red', ST: 'St' };

function clubDisplay(name) {
  const s = String(name ?? '').trim();
  const [first, ...rest] = s.split(' ');
  return rest.length && SHOUTED[first] ? [SHOUTED[first], ...rest].join(' ') : s;
}

/** House rule: no em or en dash in anything we post. A score reads 1-1. */
const plainDashes = s => String(s ?? '').replace(/(\d)\s*[–—]\s*(?=\d)/g, '$1-').replace(/\s*[–—]\s*/g, ', ');

/** A tracker row and its flags with the names and dashes put right. */
function cleanMatch(m) {
  const homeTeam = clubDisplay(m.homeTeam), awayTeam = clubDisplay(m.awayTeam);
  const fix = s => plainDashes(s).split(m.homeTeam).join(homeTeam).split(m.awayTeam).join(awayTeam);
  // The feed's own spelling stays: lineups (kit colours) are keyed on it.
  return { ...m, homeTeam, awayTeam, homeFeedName: m.homeTeam, awayFeedName: m.awayTeam,
    flags: (m.flags ?? []).map(f => ({ ...f, title: fix(f.title), detail: fix(f.detail) })) };
}

module.exports = { clubDisplay, plainDashes, cleanMatch };
