'use strict';

/**
 * lib/flagResultCard — "How it ended", the full-time follow-up to a flag card.
 *
 * Two steps and nothing else: what we saw when we flagged it, with the score at
 * that moment, then what happened after it, with the final score. The first
 * version (29 Dec 2026) drew a timeline and a running count; on Tottenham 1-1
 * Brighton it said "No goal came" beside a 1-1 score, and Owen could not follow
 * it. A flag that came to nothing gets exactly the same card.
 */

const { accentFor, _parts } = require('./flagCard');
const { _kit } = require('./discordCards');
const { h, text, wordmark, C } = _kit;
const { W, H, PAD, HERO, DISPLAY, rgba, big, stage, darkPill, fit, scoreLine, toPng } = _parts;

/** One step of the story: when, the sentence, and the score at that moment. */
function step(when, sentences, score, accent, last) {
  return h('div', { gap: 26, alignItems: 'stretch' },
    h('div', { flexDirection: 'column', alignItems: 'center', width: 30, flexShrink: 0 },
      h('div', { width: 30, height: 30, borderRadius: 15, marginTop: 4, border: `5px solid ${accent}`, backgroundColor: last ? accent : C.card }),
      last ? null : h('div', { width: 5, flexGrow: 1, backgroundColor: rgba(accent, 0.45) })),
    h('div', { flexDirection: 'column', flexGrow: 1, flexBasis: 0, paddingBottom: last ? 0 : 38 },
      text(when, { fontSize: 27, fontWeight: 800, color: accent }),
      ...sentences.map(s => text(s, { width: 620, fontSize: 34, fontWeight: 600, color: C.ink, lineHeight: 1.3, marginTop: 8 }))),
    h('div', { alignItems: 'center', justifyContent: 'center', width: 168, height: 104, borderRadius: 24, backgroundColor: C.tile, flexShrink: 0 },
      big(score, { fontSize: 44, color: C.ink })));
}

/** match from lib/flagResult.finishedMatch, flag its graded row, line from resultLine, story from resultStory. */
async function flagResultCard(match, flag, line, story) {
  const accent = accentFor(flag.kind);
  const reds = s => match.events.filter(e => e.kind === 'red' && e.side === s).length;
  const size = Math.min(fit(match.homeTeam, 66, 860 - reds('home') * 46), fit(match.awayTeam, 66, 860 - reds('away') * 46));
  const chip = (s, style) => text(s, { fontSize: 25, fontWeight: 800, borderRadius: 24, padding: '9px 22px', ...style });
  const row = (s, name, goals) => scoreLine(name, goals, reds(s), false, accent, size);

  return toPng(h('div', { flexDirection: 'column', width: W, height: H, backgroundColor: C.page, fontFamily: 'Onest, OnestExt', position: 'relative' },
    stage(match, match.colors),
    h('div', { flexDirection: 'column', justifyContent: 'space-between', height: HERO - 14, padding: `36px ${PAD}px 22px`, flexShrink: 0 },
      h('div', { justifyContent: 'space-between', alignItems: 'center' },
        h('div', { gap: 12 },
          h('div', { alignItems: 'center', height: 56, padding: '0 24px', borderRadius: 28, backgroundColor: '#FFFFFF' },
            text('Full-time', { fontSize: 28, fontWeight: 800, color: C.page })),
          match.league ? darkPill(text(match.league, { fontSize: 26, fontWeight: 600, color: C.ink, maxWidth: 400, whiteSpace: 'nowrap', overflow: 'hidden' })) : null),
        darkPill(wordmark(24, '#FFFFFF'))),
      h('div', { flexDirection: 'column' }, row('home', match.homeTeam, match.homeGoals), row('away', match.awayTeam, match.awayGoals))),
    h('div', { flexDirection: 'column', flexGrow: 1, padding: `0 ${PAD}px 36px` },
      h('div', { padding: 3, borderRadius: 40, backgroundImage: `linear-gradient(115deg, ${rgba(accent, 0.25)} 0%, ${rgba(accent, 0.45)} 55%, #FFFFFF 78%, ${accent} 88%, ${rgba(accent, 0.5)} 100%)` },
        h('div', { flexDirection: 'column', flexGrow: 1, borderRadius: 37, backgroundColor: C.card, padding: '34px 36px 40px' },
          h('div', {}, chip('How it ended', { color: C.page, backgroundColor: accent })),
          big(line, { fontSize: fit(line, 50, 880, 0.68), fontWeight: 700, color: C.ink, lineHeight: 1.18, marginTop: 22, whiteSpace: 'nowrap' }),
          h('div', { flexDirection: 'column', marginTop: 40 },
            step(`When we posted, ${story.at}`, [story.then], story.scoreThen, accent, false),
            step('By full-time', story.after, `${match.homeGoals}-${match.awayGoals}`, accent, true)))),
      h('div', { flexGrow: 1 }),
      h('div', { height: 86, borderRadius: 28, backgroundColor: accent, alignItems: 'center', justifyContent: 'space-between', padding: '0 34px', flexShrink: 0 },
        text('Follow the next one live', { fontFamily: DISPLAY, fontWeight: 700, fontSize: 28, letterSpacing: -1, color: C.page }),
        text('maxedge.live/in-play', { fontSize: 29, fontWeight: 700, color: C.page })),
      text('18+ | GamCare 0808 8020 133 | Match facts, not advice', { fontSize: 22, color: C.low, marginTop: 20, justifyContent: 'center' }))));
}

module.exports = { flagResultCard };
