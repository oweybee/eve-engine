'use strict';

/**
 * lib/discordPropsMotion — tonight's player props as a short X video that
 * pages through the /player-props board stat by stat (owner, 10 Dec 2026:
 * "go through the player props page by page … SOTs, shots, fouled, fouls
 * won, cards, saves, 1+, 2+, 3+ for each").
 *
 *   HOOK   one player's 10 from 10, counted up
 *   PAGES  one page per stat, swiped in like the site's tabs. On each page
 *          the 1+ / 2+ / 3+ tabs step across, and every block carries the
 *          number the player actually recorded in that game, so the reader
 *          watches the same games light or go dark as the line rises.
 *   END    the page on maxedge.live that holds every player on every line.
 *
 * Cards get a 1+ tab only: 2+ cards in one game is a sending off, and the
 * best record on tonight's slate is 2 games in 10, which is not a line.
 *
 * Data in is the shape scripts/renderMotion.js reads from a JSON file:
 * [{ stat, title, unit, plural, lines: { "1": [[name, team, opponent, ko, values]] } }]
 * with values oldest first. Only players the availability check kept.
 */

const K = require('./discordCards')._kit;
const M = require('./discordMotion');
// Kit colours by club name from lineups.team_colors, set per render (opts.kits),
// so a club missing from KITS still gets its own colours rather than grey.
let KITCOL = {};
const { C, W, H, PAD, INNER, h, text, svgImg, cutCard, chip, badgeImg } = K;
const { seg, clamp, easeInOut, HEAD, layer, rise, frame, topBar, markTop, counter, endCard } = M._parts;

const HOOK = 3.6;
const TAB = 3.3;           // seconds a tab is shown: long enough to read three rows
const SWIPE = 0.6;         // page swipe in and out
const END = 5.5;
const ROWS = 3;            // players per line: more than three cannot be read in one hold

const tabLen = pg => (Object.keys(pg.lines).length === 1 ? 4.2 : TAB);
const pageLen = pg => SWIPE + Object.keys(pg.lines).length * tabLen(pg) + 0.35;

const ellipsis = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };

/** One game: a block with the recorded number in it, lit when it clears. */
function block(v, hit, p, w) {
  const fill = hit ? C.green : C.track;
  const ink = hit ? C.barInk : C.low;
  return h('div', { width: w, height: 76, backgroundColor: fill, alignItems: 'center', justifyContent: 'center',
    opacity: 0.35 + 0.65 * p, transform: `scale(${(0.86 + 0.14 * p).toFixed(3)})` },
    text(String(v), { color: ink, fontSize: 34, fontWeight: 800, lineHeight: 1 }));
}

/** A player row: who, when, hits of games, then the run of games. */
function playerRow([name, team, opp, ko, vals], line, p, first) {
  const hits = vals.filter(v => v >= line).length;
  const n = vals.length;
  const w = Math.floor((INNER - 64 - 9 * 8) / 10);
  return h('div', { flexDirection: 'column', padding: '32px 0', borderTop: first ? 'none' : `1px solid ${C.border}`, ...rise(p, 24) },
    h('div', { alignItems: 'center' },
      badgeImg(team, 64, KITCOL[team]),
      h('div', { flexDirection: 'column', marginLeft: 18, flexGrow: 1, width: 560 },
        text(name, { color: C.ink, fontSize: 42, fontWeight: 800, ...ellipsis }),
        text(`${team} v ${opp} · ${ko}`, { color: C.low, fontSize: 28, marginTop: 6, ...ellipsis })),
      h('div', { alignItems: 'baseline' },
        text(String(hits), { color: hits === n ? C.green : C.ink, fontFamily: HEAD, fontSize: 66, fontWeight: 800, lineHeight: 1 }),
        text(`/${n}`, { color: C.dim, fontFamily: HEAD, fontSize: 36, fontWeight: 800, marginLeft: 4 }))),
    h('div', { marginTop: 22, gap: 8 },
      ...vals.map((v, i) => block(v, v >= line, clamp(p * 1.6 - i * 0.06), w))));
}

/** The tab strip: 1+ 2+ 3+, the live one filled. Cards show only 1+. */
function tabs(lines, active, slide) {
  const all = ['1', '2', '3'];
  return h('div', { gap: 14, marginTop: 26 },
    ...all.map(k => {
      const on = k === active;
      const has = lines.includes(k);
      const p = on ? slide : 0;
      const style = { bg: on ? C.bar : C.card, ink: on ? C.barInk : has ? C.mid : C.lit, ground: C.page,
        line: on ? C.bar : C.border, size: 34, weight: 800, pad: '16px 30px', spacing: 0 };
      return h('div', { transform: `scale(${(1 + 0.06 * Math.sin(p * Math.PI)).toFixed(3)})` }, chip(`${k}+`, style));
    }));
}

/** A thin bar that fills while a tab is held, so the reader can see when it will change. */
const holdBar = f => h('div', { marginTop: 18, height: 6, backgroundColor: C.track, width: INNER },
  h('div', { height: 6, width: Math.round(INNER * clamp(f)), backgroundColor: C.bar }));

function page(pg, idx, count, lt) {
  const keys = Object.keys(pg.lines);
  const k = Math.min(keys.length - 1, Math.max(0, Math.floor((lt - SWIPE * 0.6) / tabLen(pg))));
  const active = keys[k];
  const tabT = lt - SWIPE * 0.6 - k * tabLen(pg);
  const rows = pg.lines[active].slice(0, ROWS);
  const inP = seg(lt, 0, SWIPE, easeInOut);
  const outP = seg(lt, pageLen(pg) - SWIPE * 0.7, pageLen(pg), easeInOut);
  const x = Math.round((1 - inP) * W * 0.9 - outP * W * 0.9);
  const note = pg.stat === 'card'
    ? '2+ cards in a game is a red. Tonight\'s best is 2 in 10, so no line.'
    : `Each block is one of their recent games, with the ${pg.plural} they recorded. Green clears the line.`;
  return h('div', { flexDirection: 'column', padding: `40px ${PAD}px 0`, transform: `translateX(${x}px)`, opacity: 1 - outP * 0.6 },
    h('div', { alignItems: 'baseline', justifyContent: 'space-between' },
      text(pg.title, { fontFamily: HEAD, color: C.ink, fontSize: 60, fontWeight: 800, letterSpacing: -2 }),
      text(`${idx + 1}/${count}`, { color: C.dim, fontSize: 28, fontWeight: 700 })),
    tabs(keys, active, seg(tabT, 0, 0.35)),
    holdBar(tabT / tabLen(pg)),
    text(note, { color: C.low, fontSize: 26, marginTop: 22, lineHeight: 1.3 }),
    cutCard({ marginTop: 22, padding: '0 32px', flexDirection: 'column' },
      ...rows.map((r, i) => playerRow(r, Number(active), seg(tabT, 0.1 + i * 0.15, 0.7 + i * 0.15), i === 0))));
}

function propsFilm(pages, { fixtures, checkedAt, kits = {} } = {}) {
  if (!pages?.length) return null;
  KITCOL = kits ?? {};
  const starts = [];
  let t0 = HOOK;
  for (const pg of pages) { starts.push(t0); t0 += pageLen(pg); }
  const endAt = t0;
  const duration = endAt + END;

  // Hook: the strongest 1+ record on the first page.
  const lead = pages[0].lines['1'][0];
  const [lName, lTeam, lOpp, lKo, lVals] = lead;
  const lHits = lVals.filter(v => v >= 1).length;
  const players = new Set(pages.flatMap(pg => Object.values(pg.lines).flat().map(r => r[0]))).size;

  function frameAt(t) {
    if (t < HOOK + 0.3) {
      const out = seg(t, HOOK - 0.1, HOOK + 0.3);
      const shown = Math.floor(seg(t, 0.3, 2.0, x => x) * lVals.length + 0.0001);
      const n = lVals.slice(0, shown).filter(v => v >= 1).length;
      const w = Math.floor((INNER - 9 * 8) / 10);
      return frame(t, markTop(1 - out), layer({ padding: `0 ${PAD}px`, justifyContent: 'center', opacity: 1 - out },
        text(`TONIGHT · 1+ ${pages[0].unit.toUpperCase()} IN`, { color: C.green, fontSize: 30, fontWeight: 800, letterSpacing: 4, ...rise(seg(t, 0, 0.3)) }),
        h('div', { alignItems: 'flex-end', marginTop: 10 },
          counter(String(n), 250, C.ink), counter(`/${lVals.length}`, 110, C.dim, { marginBottom: 22, marginLeft: 8 })),
        text('of his last 10 games', { color: C.mid, fontSize: 40, fontWeight: 600, marginTop: 4 }),
        h('div', { marginTop: 40, gap: 8 },
          ...lVals.map((v, i) => block(v, v >= 1, clamp(seg(t, 0.3, 2.0, x => x) * lVals.length - i), w))),
        text(lName, { fontFamily: HEAD, color: C.ink, fontSize: 64, fontWeight: 800, marginTop: 50, ...rise(seg(t, 1.9, 2.3)) }),
        text(`${lTeam} v ${lOpp} · ${lKo}`, { color: C.green, fontSize: 32, fontWeight: 700, marginTop: 10, ...rise(seg(t, 2.05, 2.45)) })));
    }
    if (t < endAt) {
      let i = starts.length - 1;
      while (i > 0 && t < starts[i]) i--;
      const lt = t - starts[i];
      const barP = seg(t, HOOK, HOOK + 0.4);
      return frame(t, layer({},
        topBar(barP, 'PLAYER PROPS · TONIGHT'),
        page(pages[i], i, pages.length, lt)));
    }
    return frame(t, endCard(t, endAt, {
      color: C.bar,
      lead: 'Every player, every line, every game tonight',
      big: String(fixtures ?? players), bigNote: fixtures ? 'games on the board tonight' : 'players on the board tonight',
      url: 'maxedge.live/player-props',
      caveat: 'Form shows what happened, not what will. Check team news before kick-off.',
    }));
  }
  return { duration, frameAt };
}

module.exports = { propsFilm };
