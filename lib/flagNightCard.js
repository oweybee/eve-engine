'use strict';

/**
 * lib/flagNightCard — "What happened next": the day's flagged matches on one
 * picture (owner, 29 Dec 2026). One row a match: the score, what we saw and
 * when, and what happened after it. Ticks and crosses both show, in league
 * order, so the order never favours the ones that came good. It is titled for
 * someone who has never heard of a flag: most people who see it on X have not.
 *
 * rows: [{ home, away, homeGoals, awayGoals, colors, saw, after, good }]
 */

const { _parts } = require('./flagCard');
const { _kit } = require('./discordCards');
const { h, text, svgImg, wordmark, badgeImg, C } = _kit;
const { W, H, PAD, DISPLAY, rgba, big, toPng } = _parts;

const ROWS_PER_PAGE = 9;
const YES = '#99EC72', NO = '#FF646B';
const mark = good => svgImg(26, 26, good
  ? `<path d="M5 14L11 20L22 7" fill="none" stroke="${YES}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`
  : `<path d="M7 7L19 19M19 7L7 19" fill="none" stroke="${NO}" stroke-width="4" stroke-linecap="round"/>`);

function row(r, last) {
  const names = `${r.home} ${r.homeGoals}-${r.awayGoals} ${r.away}`;
  return h('div', { alignItems: 'center', height: 98, borderBottom: last ? 'none' : `2px solid ${C.border}` },
    h('div', { width: 88, flexShrink: 0 }, badgeImg(r.home, 42, r.colors?.home),
      h('div', { marginLeft: -14 }, badgeImg(r.away, 42, r.colors?.away))),
    h('div', { flexDirection: 'column', width: 536, flexShrink: 0 },
      text(names, { fontSize: Math.min(31, Math.floor(960 / names.length)), fontWeight: 700, color: C.ink, whiteSpace: 'nowrap' }),
      text(r.saw, { fontSize: 23, fontWeight: 500, color: C.low, marginTop: 4, whiteSpace: 'nowrap' })),
    h('div', { flexGrow: 1 }),
    h('div', { alignItems: 'center', gap: 10, height: 50, flexShrink: 0, padding: '0 16px 0 12px', borderRadius: 26, backgroundColor: rgba(r.good ? YES : NO, 0.12) },
      mark(r.good), text(r.after, { fontSize: 23, fontWeight: 700, color: C.ink, whiteSpace: 'nowrap' })));
}

/** One picture per nine matches. day: "Tuesday 29 December". */
async function flagNightCards(rows, day) {
  const pages = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_PAGE) pages.push(rows.slice(i, i + ROWS_PER_PAGE));
  return Promise.all(pages.map((page, i) => toPng(
    h('div', { flexDirection: 'column', width: W, height: H, backgroundColor: C.page, fontFamily: 'Onest, OnestExt', padding: `40px ${PAD}px 34px` },
      h('div', { justifyContent: 'space-between', alignItems: 'center' },
        h('div', {}, text(pages.length > 1 ? `${day}  ·  ${i + 1} of ${pages.length}` : day, { fontSize: 26, fontWeight: 600, color: C.ink })),
        wordmark(26, '#FFFFFF')),
      big('What happened next', { fontSize: 60, color: C.ink, marginTop: 30 }),
      text('Games we flagged live today, and how they turned out', { fontSize: 28, fontWeight: 500, color: C.mid, marginTop: 8 }),
      h('div', { flexDirection: 'column', marginTop: 26, padding: '4px 24px', borderRadius: 36, backgroundColor: C.card, border: `2px solid ${C.border}` },
        page.map((r, k) => row(r, k === page.length - 1))),
      h('div', { flexGrow: 1 }),
      h('div', { height: 80, borderRadius: 26, backgroundColor: YES, alignItems: 'center', justifyContent: 'space-between', padding: '0 34px', flexShrink: 0 },
        text('Follow the next ones live', { fontFamily: DISPLAY, fontWeight: 700, fontSize: 27, letterSpacing: -1, color: C.page }),
        text('maxedge.live/in-play', { fontSize: 28, fontWeight: 700, color: C.page })),
      text('18+ | GamCare 0808 8020 133 | Match facts, not advice', { fontSize: 22, color: C.low, marginTop: 16, justifyContent: 'center' })))));
}

module.exports = { flagNightCards, ROWS_PER_PAGE };
