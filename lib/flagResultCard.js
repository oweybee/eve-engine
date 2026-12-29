'use strict';

/**
 * lib/flagResultCard — "How it ended", the full-time follow-up to a flag card.
 *
 * The same frame as lib/flagCard, so the two read as one story. The picture is
 * the match on a line: goals and red cards by side, and a white marker where the
 * flag went up. A flag that came to nothing gets exactly the same card.
 */

const { accentFor, KICKER, ACCENT, _parts } = require('./flagCard');
const { _kit } = require('./discordCards');
const { h, text, wordmark, C } = _kit;
const { W, H, PAD, HERO, DISPLAY, rgba, big, label, stage, darkPill, fit, scoreLine, historyBlock, toPng } = _parts;

const LINE_W = 888, MID = 96, GAP = 28, STEP = 52;

/** Where each event sits: on its minute, nudged off the marker and off its neighbour. */
function layout(events, flagMinute, lead) {
  const end = Math.max(95, ...events.map(e => e.minute));
  const x = min => 16 + (Math.min(min, end) / end) * (LINE_W - 32);
  const mark = x(flagMinute), last = { up: -Infinity, down: -Infinity };
  const placed = events.map(e => {
    const row = e.side === lead ? 'up' : 'down';
    let px = Math.max(x(e.minute), last[row] + STEP);
    if (Math.abs(px - mark) < GAP) px = e.minute <= flagMinute && mark - GAP >= last[row] + STEP ? mark - GAP : mark + GAP;
    last[row] = px;
    return { ...e, row, x: px };
  });
  // A late rush can run past the end of the line: pull the row back in, keeping its spacing.
  for (const row of ['up', 'down']) {
    let max = LINE_W - 24;
    for (const e of placed.filter(p => p.row === row).reverse()) { e.x = Math.min(e.x, max); max = e.x - STEP; }
  }
  return { mark, placed };
}

function timeline(match, flag, accent) {
  const lead = flag.side ?? 'home', minute = Number(flag.est_minute);
  const { mark, placed } = layout(match.events, minute, lead);
  const abs = (left, top, style, ...kids) => h('div', { position: 'absolute', left, top, ...style }, ...kids);
  const kids = [
    abs(16, MID - 3, { width: LINE_W - 32, height: 6, borderRadius: 3, backgroundColor: C.lit }),
    abs(mark, MID - 3, { width: LINE_W - 16 - mark, height: 6, borderRadius: 3, backgroundColor: rgba(accent, 0.55) }),
    abs(mark - 2, MID - 22, { width: 4, height: 44, borderRadius: 2, backgroundColor: '#FFFFFF' }),
  ];
  for (const e of placed) {
    const up = e.row === 'up', y = up ? MID - 46 : MID + 14;
    kids.push(e.kind === 'red'
      ? abs(e.x - 11, y, { width: 22, height: 32, borderRadius: 4, backgroundColor: ACCENT['red-card'] })
      : abs(e.x - 16, y, { width: 32, height: 32, borderRadius: 16, backgroundColor: up || !flag.side ? accent : '#FFFFFF' }));
    kids.push(abs(e.x - 40, up ? y - 32 : y + 36, { width: 80, justifyContent: 'center' },
      text(`${e.minute}'`, { fontSize: 21, fontWeight: 700, color: C.mid })));
  }
  const [above, below] = lead === 'home' ? [match.homeTeam, match.awayTeam] : [match.awayTeam, match.homeTeam];
  const caption = `Flagged around ${minute}'. ${above} above the line, ${below} below.`;
  return h('div', { flexDirection: 'column' },
    h('div', { position: 'relative', width: LINE_W, height: 192 }, ...kids),
    h('div', { alignItems: 'center', gap: 12 },
      h('div', { width: 4, height: 26, borderRadius: 2, backgroundColor: '#FFFFFF' }),
      label(caption, { fontSize: caption.length > 78 ? 19 : 22, color: C.low })));
}

/** match from lib/flagResult.finishedMatch, flag its graded row, line from resultLine, history or null. */
async function flagResultCard(match, flag, line, history = null) {
  const accent = accentFor(flag.kind);
  const reds = s => match.events.filter(e => e.kind === 'red' && e.side === s).length;
  const size = Math.min(fit(match.homeTeam, 66, 860 - reds('home') * 46), fit(match.awayTeam, 66, 860 - reds('away') * 46));
  const chip = (s, style) => text(s, { fontSize: 25, fontWeight: 800, borderRadius: 24, padding: '9px 22px', ...style });
  const row = (s, name, goals) => scoreLine(name, goals, reds(s), flag.side === s, accent, size);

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
        h('div', { flexDirection: 'column', flexGrow: 1, borderRadius: 37, backgroundColor: C.card, padding: '28px 36px 26px' },
          h('div', { gap: 12 }, chip('How it ended', { color: C.page, backgroundColor: accent }),
            chip(KICKER[flag.kind], { color: accent, backgroundColor: rgba(accent, 0.14) })),
          // One line always: two would push the count into the button.
          big(line, { fontSize: fit(line, 46, 880, 0.68), fontWeight: 700, color: C.ink, lineHeight: 1.18, marginTop: 18, whiteSpace: 'nowrap' }),
          h('div', { marginTop: 10 }, timeline(match, flag, accent)))),
      historyBlock(history, accent),
      h('div', { flexGrow: 1 }),
      h('div', { height: 86, borderRadius: 28, backgroundColor: accent, alignItems: 'center', justifyContent: 'space-between', padding: '0 34px', flexShrink: 0 },
        text('Follow the next one live', { fontFamily: DISPLAY, fontWeight: 700, fontSize: 28, letterSpacing: -1, color: C.page }),
        text('maxedge.live/in-play', { fontSize: 29, fontWeight: 700, color: C.page })),
      text('18+ | GamCare 0808 8020 133 | Match facts, not advice', { fontSize: 22, color: C.low, marginTop: 20, justifyContent: 'center' }))));
}

module.exports = { flagResultCard, layout };
