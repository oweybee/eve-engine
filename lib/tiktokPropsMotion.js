'use strict';

/**
 * lib/tiktokPropsMotion — tonight's player hit rates as a TikTok video,
 * 1080 x 1920 (owner, 10 Dec 2026: "at least 1.01 long … an intro frame,
 * player hitrates for tonight's football? Let's go! … optimized for TikTok").
 *
 * The same data and the same page-by-page walk as lib/discordPropsMotion,
 * laid out for TikTok's screen:
 *   - nothing above y 200 (the For You / Following header sits there)
 *   - nothing below y 1500 (caption, username and sound line)
 *   - nothing right of x 920 between y 700 and 1500 (like / comment / share)
 * so every number stays clear of TikTok's own buttons. No prices anywhere:
 * the owner's rule is no odds on TikTok.
 *
 * Holds are long on purpose (owner: "imagine someone has to read it"): a tab
 * stays up for 3.4 s, with a bar that fills while it is held, and a page
 * shows three players, not four.
 */

const K = require('./discordCards')._kit;
// Kit colours by club name from lineups.team_colors, set per render (opts.kits),
// so a club missing from KITS still gets its own colours rather than grey.
let KITCOL = {};
const { C, h, text, svgImg, cutCard, chip, badgeImg, wordmark } = K;
const { seg, clamp, easeInOut, HEAD, rise, counter } = require('./discordMotion')._parts;

// Two looks, so a daily post can alternate (owner, 10 Dec 2026: "a version
// in green and white, just to keep things fresh from day to day").
// `gtext` is green used as TEXT: on white it has to be a darker green to read.
const THEMES = {
  dark: { ...C, gtext: C.green, btext: C.bar, gridInk: '#FFFFFF', gridOp: 0.035 },
  light: { ...C,
    page: '#FFFFFF', card: '#F1F4EE', tile: '#E9EEE4', chip: '#E9EEE4', border: '#DCE3D5', soft: '#F4F7F1', lit: '#DCE3D5',
    track: '#E6EBE1', ink: '#0B0D10', mid: '#3B4148', low: '#5E656C', dim: '#7C838A',
    green: '#8FE066', gtext: '#2C8A16', btext: '#2C8A16', gridInk: '#0B0D10', gridOp: 0.05 },
  // All green: the page is the brand green and every accent flips to black
  // with green type, so the title cards, tabs, chips and lit blocks invert.
  green: { ...C,
    page: '#ADEA82', card: '#9DDB72', tile: '#9DDB72', chip: '#9DDB72', border: '#8CC963', soft: '#A5E37A', lit: '#8CC963',
    track: '#93D168', ink: '#080A0C', mid: '#1D2B15', low: '#2F4224', dim: '#3E5432',
    bar: '#080A0C', barInk: '#ADEA82', green: '#080A0C', gtext: '#080A0C', btext: '#080A0C', gridInk: '#080A0C', gridOp: 0.06 },
};
let T = THEMES.dark;

const W = 1080, H = 1920;
const L = 64;                 // left margin
const CW = 856;               // content width: right edge at 920, clear of TikTok's buttons
const TOP = 210;              // first safe line under TikTok's header

// Everything sits on a 150 bpm grid (a beat is 0.4 s, a bar 1.6 s) so the
// soundtrack can hit exactly where the picture does: every slam, cut, page
// swipe and tab change lands on a beat, and every section starts on a bar.
const BEAT = 0.4, BAR = 1.6;
const INTRO = 4 * BAR;        // 6.4
const HOOK = 3 * BAR;         // 4.8
const TAB = 2 * BAR;          // 3.2: a tab is held for two bars
const END = 4 * BAR;
const ROWS = 3;

const tabLen = pg => (Object.keys(pg.lines).length === 1 ? 3 * BAR : TAB);
// A page opens on a one-bar title card (the stat, big, on green) and then
// cuts straight to its first tab on the next bar: no swipe, no wait.
const TITLE = BAR;
const pageLen = pg => TITLE + Object.keys(pg.lines).length * tabLen(pg);
const BIG = {
  sot: ['SHOTS', 'ON TARGET'], shot: ['SHOTS', 'TAKEN'], fd: ['FOULS', 'WON'],
  foul: ['FOULS', 'COMMITTED'], sv: ['KEEPER', 'SAVES'], card: ['CARDS'],
};
const ellipsis = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };

function grid(t) {
  const step = 72, off = (t * 10) % step;
  let d = '';
  for (let x = -step; x <= W + step; x += step) d += `M${x + off} 0V${H}`;
  for (let y = -step; y <= H + step; y += step) d += `M0 ${y + off}H${W}`;
  return h('div', { position: 'absolute', top: 0, left: 0 },
    svgImg(W, H, `<path d="${d}" stroke="${T.gridInk}" stroke-opacity="${T.gridOp}" stroke-width="1"/>`));
}
const layer = (style, ...kids) => h('div', { position: 'absolute', top: 0, left: 0, width: W, height: H, flexDirection: 'column', ...style }, ...kids);
const frame = (t, ...layers) => h('div', { position: 'relative', width: W, height: H, backgroundColor: T.page,
  fontFamily: 'Onest, OnestExt', overflow: 'hidden' }, grid(t), ...layers);

/** Wordmark and section chip, sitting on the first safe line. */
const header = (op, label = 'PLAYER HIT RATES · TONIGHT') => h('div', {
  position: 'absolute', top: TOP, left: L, width: CW, alignItems: 'center', justifyContent: 'space-between', opacity: op },
  wordmark(30, T.ink),
  chip(label, { bg: T.bar, ink: T.barInk, ground: T.page, size: 20, pad: '11px 16px', spacing: 2.5 }));

/** One game: a block with the number recorded, lit when it clears the line. */
function block(v, hit, p, w, ht = 74) {
  return h('div', { width: w, height: ht, backgroundColor: hit ? T.green : T.track, alignItems: 'center', justifyContent: 'center',
    opacity: 0.35 + 0.65 * p, transform: `scale(${(0.86 + 0.14 * p).toFixed(3)})` },
    text(String(v), { color: hit ? T.barInk : T.low, fontSize: 36, fontWeight: 800, lineHeight: 1 }));
}

function playerRow([name, team, opp, ko, vals], line, p, first) {
  const hits = vals.filter(v => v >= line).length;
  const n = vals.length;
  const inner = CW - 56;
  const w = Math.floor((inner - 9 * 7) / 10);
  return h('div', { flexDirection: 'column', padding: '26px 0', borderTop: first ? 'none' : `1px solid ${T.border}`, ...rise(p, 24) },
    h('div', { alignItems: 'center' },
      badgeImg(team, 66, KITCOL[team]),
      h('div', { flexDirection: 'column', marginLeft: 18, width: inner - 66 - 18 - 170 },
        text(name, { color: T.ink, fontSize: 44, fontWeight: 800, ...ellipsis }),
        text(`${team} v ${opp}`, { color: T.low, fontSize: 28, marginTop: 6, ...ellipsis }),
        text(`Kicks off ${ko}`, { color: T.gtext, fontSize: 26, fontWeight: 700, marginTop: 4 })),
      h('div', { alignItems: 'baseline', marginLeft: 'auto' },
        text(String(hits), { color: hits === n ? T.gtext : T.ink, fontFamily: HEAD, fontSize: 72, fontWeight: 800, lineHeight: 1 }),
        text(`/${n}`, { color: T.dim, fontFamily: HEAD, fontSize: 38, fontWeight: 800, marginLeft: 4 }))),
    h('div', { marginTop: 18, gap: 7 }, ...vals.map((v, i) => block(v, v >= line, clamp(p * 1.6 - i * 0.06), w))));
}

function tabs(lines, active, slide) {
  return h('div', { gap: 14, marginTop: 28 },
    ...['1', '2', '3'].map(k => {
      const on = k === active, has = lines.includes(k), p = on ? slide : 0;
      return h('div', { transform: `scale(${(1 + 0.06 * Math.sin(p * Math.PI)).toFixed(3)})` },
        chip(`${k}+`, { bg: on ? T.bar : T.card, ink: on ? T.barInk : has ? T.mid : T.lit, ground: T.page,
          line: on ? T.bar : T.border, size: 38, weight: 800, pad: '18px 34px', spacing: 0 }));
    }));
}

const holdBar = f => h('div', { marginTop: 20, height: 7, backgroundColor: T.track, width: CW },
  h('div', { height: 7, width: Math.round(CW * clamp(f)), backgroundColor: T.bar }));

/**
 * The stat title card: one bar on green. Line one slams on the bar, line two
 * on the next beat, the top player's run of numbers drops in on beat 3, the
 * line chips on beat 4, and a black slab wipes up to land the page on the
 * next bar.
 */
function titleCard(pg, idx, count, lt) {
  const backOut = x => { x = clamp(x); return 1 + 2.9 * Math.pow(x - 1, 3) + 1.9 * Math.pow(x - 1, 2); };
  const lines = BIG[pg.stat] ?? [pg.title.toUpperCase()];
  const longest = Math.max(...lines.map(l => l.length));
  const fs = Math.min(190, Math.floor(CW / (longest * 0.86)));
  const top = pg.lines[Object.keys(pg.lines)[0]][0];
  const vals = top[4];
  const w = Math.floor((CW - 9 * 7) / 10);
  const wipe = seg(lt, TITLE - 0.22, TITLE, easeInOut);
  const stripes = (() => {
    const off = (lt * 160) % 80;
    let d = '';
    for (let x = -H; x < W + H; x += 80) d += `M${x + off} 0L${x + off + H * 0.6} ${H}`;
    return svgImg(W, H, `<path d="${d}" stroke="#080A0C" stroke-opacity="0.07" stroke-width="22"/>`);
  })();
  const keys = Object.keys(pg.lines);
  return layer({ backgroundColor: T.bar },
    h('div', { position: 'absolute', top: 0, left: 0 }, stripes),
    h('div', { position: 'absolute', top: TOP, left: L, width: CW, alignItems: 'center', justifyContent: 'space-between' },
      wordmark(30, T.barInk),
      text(`STAT ${idx + 1} OF ${count}`, { color: T.barInk, fontSize: 26, fontWeight: 800, letterSpacing: 3 })),
    text(`0${idx + 1}`, { position: 'absolute', bottom: 250, left: 380, fontFamily: HEAD, fontSize: 520, fontWeight: 800,
      letterSpacing: -40, lineHeight: 1, color: T.barInk, opacity: 0.08,
      transform: `translateY(${Math.round((1 - easeInOut(clamp(lt / 0.5))) * 120)}px)` }),
    h('div', { position: 'absolute', top: 300, left: L, width: CW, height: 1180, flexDirection: 'column', justifyContent: 'center' },
      text("TONIGHT'S", { color: T.barInk, fontSize: 38, fontWeight: 800, letterSpacing: 4, opacity: 0.7, ...rise(seg(lt, 0, 0.12), 20) }),
      ...lines.map((l, i) => {
        const p = backOut(seg(lt, i * BEAT, i * BEAT + 0.14, x => x));
        return text(l, { fontFamily: HEAD, color: T.barInk, fontSize: fs, fontWeight: 800, letterSpacing: -fs * 0.05, lineHeight: 1.02,
          marginTop: i ? 0 : 14, opacity: clamp(p * 3), transform: `scale(${(1.35 - 0.35 * p).toFixed(3)})` });
      }),
      h('div', { marginTop: 56, gap: 7 }, ...vals.map((v, i) => {
        const p = clamp((lt - 2 * BEAT - i * 0.035) / 0.1);
        return h('div', { width: w, height: 74, backgroundColor: v >= 1 ? T.barInk : 'transparent', border: `3px solid ${T.barInk}`,
          alignItems: 'center', justifyContent: 'center', opacity: p, transform: `translateY(${Math.round((1 - p) * -60)}px)` },
          text(String(v), { color: T.bar, fontSize: 34, fontWeight: 800 }));
      })),
      text(`${top[0]} · ${top[1]}`, { color: T.barInk, fontSize: 30, fontWeight: 700, marginTop: 18, ...rise(seg(lt, 2.5 * BEAT, 2.5 * BEAT + 0.15), 16) }),
      h('div', { gap: 14, marginTop: 40 }, ...['1', '2', '3'].map((k, i) => {
        const has = keys.includes(k);
        const p = backOut(seg(lt, 3 * BEAT + i * 0.06, 3 * BEAT + i * 0.06 + 0.12, x => x));
        return h('div', { transform: `scale(${p.toFixed(3)})`, opacity: clamp(p * 2) },
          chip(`${k}+`, { bg: has ? T.barInk : T.bar, ink: has ? T.bar : T.barInk, line: T.barInk, ground: T.bar, size: 40, weight: 800, pad: '18px 36px', spacing: 0 }));
      }))),
    h('div', { position: 'absolute', left: 0, width: W, top: Math.round(H * (1 - wipe)), height: H, backgroundColor: T.page }));
}

function page(pg, idx, count, lt) {
  const keys = Object.keys(pg.lines);
  const k = Math.min(keys.length - 1, Math.max(0, Math.floor(lt / tabLen(pg))));
  const active = keys[k];
  const tabT = lt - k * tabLen(pg);
  const rows = pg.lines[active].slice(0, ROWS);
  const note = pg.stat === 'card'
    ? 'Two cards in one game is a red, so cards stop at 1+.'
    : `Each block is a recent game and the ${pg.plural} that player recorded. Green means he reached it.`;
  return h('div', { position: 'absolute', top: TOP + 84, left: L, width: CW, flexDirection: 'column' },
    h('div', { alignItems: 'baseline', justifyContent: 'space-between' },
      text(pg.title, { fontFamily: HEAD, color: T.ink, fontSize: 64, fontWeight: 800, letterSpacing: -2, lineHeight: 1.05 }),
      text(`${idx + 1}/${count}`, { color: T.dim, fontSize: 30, fontWeight: 700 })),
    tabs(keys, active, seg(tabT, 0, 0.2)),
    holdBar(tabT / tabLen(pg)),
    text(note, { color: T.low, fontSize: 27, marginTop: 18, lineHeight: 1.3 }),
    cutCard({ marginTop: 20, padding: '0 28px', flexDirection: 'column', bg: T.card, ground: T.page, line: T.border, lit: false },
      ...rows.map((r, i) => playerRow(r, Number(active), seg(tabT, i * 0.1, i * 0.1 + 0.25), i === 0))));
}

function propsTikTok(pages, { fixtures, date = 'Tonight', theme = 'dark', kits = {} } = {}) {
  if (!pages?.length) return null;
  T = THEMES[theme] ?? THEMES.dark;
  KITCOL = kits ?? {};
  const starts = [];
  let t0 = INTRO + HOOK;
  for (const pg of pages) { starts.push(t0); t0 += pageLen(pg); }
  const endAt = t0;
  const duration = endAt + END;
  const lead = pages[0].lines['1'][0];
  const [lName, lTeam, lOpp, lKo, lVals] = lead;

  // ── INTRO ────────────────────────────────────────────────────────────────
  // Built from tonight's own numbers, never stock motion:
  //   bar 1    a tilted wall of real game counts lights up; "TONIGHT" slams
  //            down on beat 3
  //   bar 2    four hard cuts, one per beat, of tonight's perfect records
  //   bar 3    PLAYER lands on the bar, HIT RATES on the next beat, the slab
  //            on the next
  //   bar 4    LET'S GO lands on the bar; the green wipe lands on the drop
  const wallVals = pages.flatMap(pg => Object.values(pg.lines).flat().map(r => r[4])).flat();
  const perfect = [];
  for (const pg of pages) {
    for (const [k, rows] of Object.entries(pg.lines)) {
      const r = rows.find(x => x[4].length >= 10 && x[4].every(v => v >= Number(k)));
      if (r && !perfect.some(p => p.name === r[0])) perfect.push({ name: r[0], team: r[1], ko: r[3], line: k, label: pg.title });
    }
  }
  const montage = perfect.slice(0, 5);
  const backOut = x => { x = clamp(x); const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };

  function wall(t, lit) {
    const cols = 12, rows = 26, bw = 132, gap = 10;
    const drift = (t * 60) % (bw + gap);
    const cells = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < cols; c++) {
        const i = (r * cols + c) * 7 % wallVals.length;
        const v = wallVals[i];
        const on = clamp((t * 1.6 - (c + r) * 0.05) * 3) * lit;
        const hit = v >= 2;
        row.push(h('div', { width: bw, height: 96, backgroundColor: on > 0.5 && hit ? T.green : T.card,
          alignItems: 'center', justifyContent: 'center', opacity: 0.25 + 0.55 * on },
          text(String(v), { color: on > 0.5 && hit ? T.barInk : T.dim, fontSize: 44, fontWeight: 800, fontFamily: HEAD })));
      }
      cells.push(h('div', { gap }, ...row));
    }
    return h('div', { position: 'absolute', top: -420 - drift, left: -560, flexDirection: 'column', gap,
      transform: 'rotate(-12deg)' }, ...cells);
  }

  function intro(t) {
    // 1. the wall and TONIGHT
    if (t < BAR) {
      const slam = backOut(seg(t, 0.6, 0.8, x => x));   // lands on beat 3
      const sc = 2.4 - 1.4 * slam;
      return layer({},
        wall(t, 1),
        h('div', { position: 'absolute', top: 0, left: 0, width: W, height: H, backgroundColor: T.page, opacity: 0.35 }),
        // The hook is readable from frame 0 (rulebook: frame 0 shows the hook);
        // TONIGHT still slams in underneath it on beat 3.
        h('div', { position: 'absolute', top: 560, left: 0, width: W, justifyContent: 'center' },
          h('div', { backgroundColor: T.bar, padding: '16px 30px' },
            text('PLAYER HIT RATES', { fontFamily: HEAD, color: T.barInk, fontSize: 70, fontWeight: 800, letterSpacing: -3, lineHeight: 1, whiteSpace: 'nowrap' }))),
        h('div', { position: 'absolute', top: 760, left: 0, width: W, justifyContent: 'center', opacity: clamp(seg(t, 0.6, 0.66)),
          transform: `scale(${sc.toFixed(3)})` },
          h('div', { backgroundColor: T.page, padding: '18px 34px' },
            text('TONIGHT', { fontFamily: HEAD, color: T.ink, fontSize: 150, fontWeight: 800, letterSpacing: -6, lineHeight: 1 }))));
    }
    // 2. montage of perfect records, colours flipping on every cut
    const cuts = montage.slice(0, 4);
    const mEnd = 2 * BAR - 0.15;
    if (t < mEnd) {
      const i = Math.min(cuts.length - 1, Math.floor((t - BAR) / BEAT));
      const m = cuts[i];
      const lt = t - BAR - i * BEAT;
      const inv = i % 2 === 0;
      const bg = inv ? T.bar : T.page, ink = inv ? T.barInk : T.ink, sub = inv ? T.barInk : T.gtext;
      const z = 1.12 - 0.12 * backOut(clamp(lt / 0.12));
      return layer({ backgroundColor: bg },
        h('div', { position: 'absolute', top: 560, left: L, width: CW, flexDirection: 'column', transform: `scale(${z.toFixed(3)})` },
          text(`${m.line}+ ${m.label.toUpperCase()}`, { color: sub, fontSize: 38, fontWeight: 800, letterSpacing: 3 }),
          text('10/10', { fontFamily: HEAD, color: ink, fontSize: 250, fontWeight: 800, letterSpacing: -12, lineHeight: 1, marginTop: 14 }),
          text(m.name, { fontFamily: HEAD, color: ink, fontSize: 68, fontWeight: 800, letterSpacing: -2, marginTop: 30, ...ellipsis }),
          text(`${m.team} · ${m.ko}`, { color: ink, opacity: 0.75, fontSize: 34, fontWeight: 700, marginTop: 10, ...ellipsis }),
          h('div', { marginTop: 44, gap: 7 }, ...Array.from({ length: 10 }, (_, k) => h('div', { width: 79, height: 74,
            backgroundColor: inv ? T.barInk : T.green, opacity: clamp(lt * 40 - k * 0.6) })))));
    }
    // 3. PLAYER / HIT RATES
    const ltt = t - mEnd;
    if (t < 3 * BAR - 0.15) {
      const a = backOut(seg(ltt, 0.0, 0.15, x => x));
      const b = backOut(seg(ltt, 0.4, 0.55, x => x));
      const slab = seg(ltt, 0.8, 0.95);
      const hit = Math.min(Math.abs(ltt - 0.15), Math.abs(ltt - 0.55));
      const shake = hit < 0.2 ? Math.round(Math.sin(ltt * 90) * 8 * (1 - hit / 0.2)) : 0;
      return layer({},
        wall(t, 0.35),
        h('div', { position: 'absolute', top: 0, left: 0, width: W, height: H, backgroundColor: T.page, opacity: 0.78 }),
        h('div', { position: 'absolute', top: 560, left: L + shake, width: CW, flexDirection: 'column' },
          text('PLAYER', { fontFamily: HEAD, color: T.ink, fontSize: 150, fontWeight: 800, letterSpacing: -7, lineHeight: 1,
            transform: `translateX(${Math.round((1 - a) * -900)}px)` }),
          h('div', { position: 'relative', marginTop: 16, transform: `translateX(${Math.round((1 - b) * 900)}px)` },
            h('div', { position: 'absolute', top: 6, left: -16, height: 150, width: Math.round((CW + 32) * slab), backgroundColor: T.bar }),
            text('HIT RATES', { fontFamily: HEAD, color: slab > 0.55 ? T.barInk : T.btext, fontSize: 128, fontWeight: 800, letterSpacing: -7, lineHeight: 1.25 })),
          text(fixtures ? `${fixtures} games tonight. ${pages.length} stats. Every player.` : `${pages.length} stats. Every player.`,
            { color: T.ink, fontSize: 42, fontWeight: 700, marginTop: 44, ...rise(seg(ltt, 1.15, 1.35)) })));
    }
    // 4. LET'S GO, then a green wipe into the hook
    const g = t - (3 * BAR - 0.15);
    const punch = backOut(seg(g, 0, 0.15, x => x));
    const wipe = seg(t, INTRO - 0.5, INTRO, easeInOut);
    return layer({},
      wall(t, 1),
      h('div', { position: 'absolute', top: 0, left: 0, width: W, height: H, backgroundColor: T.page, opacity: 0.6 }),
      h('div', { position: 'absolute', top: 720, left: 0, width: W, justifyContent: 'center',
        transform: `scale(${(0.4 + 0.6 * punch).toFixed(3)})` },
        h('div', { backgroundColor: T.bar, padding: '30px 50px' },
          text("LET'S GO", { fontFamily: HEAD, color: T.barInk, fontSize: 150, fontWeight: 800, letterSpacing: -6, lineHeight: 1 }))),
      h('div', { position: 'absolute', left: 0, width: W, top: Math.round(H * (1 - wipe)), height: H, backgroundColor: T.bar }));
  }

  function hook(lt) {
    const out = seg(lt, HOOK - 0.35, HOOK);
    const reveal = clamp((lt - BEAT) / (BEAT / 2) + 1, 0, lVals.length);
    const n = lVals.slice(0, Math.floor(reveal + 0.0001)).filter(v => v >= 1).length;
    const w = Math.floor((CW - 9 * 7) / 10);
    const unwipe = seg(lt, 0, 0.4, easeInOut);
    const slab = h('div', { position: 'absolute', left: 0, width: W, top: Math.round(-H * unwipe), height: H, backgroundColor: T.bar });
    return layer({ opacity: 1 - out },
      header(1),
      h('div', { position: 'absolute', top: 470, left: L, width: CW, flexDirection: 'column' },
        text(`1+ ${pages[0].unit.toUpperCase()} IN`, { color: T.gtext, fontSize: 34, fontWeight: 800, letterSpacing: 4, ...rise(seg(lt, 0, 0.3)) }),
        h('div', { alignItems: 'flex-end', marginTop: 12 },
          counter(String(n), 280, T.ink), counter(`/${lVals.length}`, 120, T.dim, { marginBottom: 26, marginLeft: 8 })),
        text('of his last 10 games', { color: T.mid, fontSize: 44, fontWeight: 600, marginTop: 6 }),
        h('div', { marginTop: 46, gap: 7 }, ...lVals.map((v, i) => block(v, v >= 1, clamp(reveal - i), w))),
        text(lName, { fontFamily: HEAD, color: T.ink, fontSize: 70, fontWeight: 800, marginTop: 56, ...rise(seg(lt, 2.25, 2.4)) }),
        text(`${lTeam} v ${lOpp}`, { color: T.mid, fontSize: 36, fontWeight: 700, marginTop: 12, ...rise(seg(lt, 2.45, 2.6)) }),
        text(`Kicks off ${lKo} tonight`, { color: T.gtext, fontSize: 34, fontWeight: 700, marginTop: 8, ...rise(seg(lt, 2.65, 2.8)) })),
      slab);
  }

  function end(lt) {
    const p = k => seg(lt, k, k + 0.5);
    const pulse = 1 + 0.035 * Math.sin(lt * 5) * seg(lt, 1.2, 1.6);
    return layer({ padding: `${TOP}px ${L}px 0` },
      h('div', { ...rise(p(0)) }, wordmark(36, T.ink)),
      h('div', { flexDirection: 'column', marginTop: 260, width: CW },
        text('Every player.', { fontFamily: HEAD, color: T.ink, fontSize: 64, fontWeight: 800, letterSpacing: -2, lineHeight: 1.1, ...rise(p(0.1)) }),
        text('Every stat.', { fontFamily: HEAD, color: T.ink, fontSize: 64, fontWeight: 800, letterSpacing: -2, lineHeight: 1.1, ...rise(p(0.18)) }),
        text('Every game tonight.', { fontFamily: HEAD, color: T.btext, fontSize: 64, fontWeight: 800, letterSpacing: -2, lineHeight: 1.1, ...rise(p(0.25)) }),
        text('Shots, shots on target, fouls, cards and saves, with every player\'s last 10 laid out game by game.',
          { color: T.mid, fontSize: 36, marginTop: 34, lineHeight: 1.35, ...rise(p(0.45)) }),
        h('div', { marginTop: 60, ...rise(p(0.7)), transform: `${rise(p(0.7)).transform} scale(${pulse.toFixed(4)})` },
          chip('Who stands out? Comment the player.', { bg: T.bar, ink: T.barInk, ground: T.page, size: 38, weight: 800, pad: '26px 34px', spacing: 0.2 })),
        text('Like and follow for more', { fontFamily: HEAD, color: T.btext, fontSize: 40, fontWeight: 800, marginTop: 34, ...rise(p(0.8)) }),
        text('Form shows what happened, not what will. Check team news before kick-off.',
          { color: T.low, fontSize: 28, marginTop: 40, lineHeight: 1.35, ...rise(p(0.9)) }),
        ));
  }

  function frameAt(t) {
    if (t < INTRO) return frame(t, intro(t));
    if (t < INTRO + HOOK) return frame(t, hook(t - INTRO));
    if (t < endAt) {
      let i = starts.length - 1;
      while (i > 0 && t < starts[i]) i--;
      const lt = t - starts[i];
      if (lt < TITLE) return frame(t, titleCard(pages[i], i, pages.length, lt));
      return frame(t, layer({}, header(1), page(pages[i], i, pages.length, lt - TITLE)));
    }
    return frame(t, end(t - endAt));
  }
  return { duration, frameAt, size: { width: W, height: H } };
}

/**
 * The beats the picture hits, for the soundtrack: each page swipe and tab
 * change, and the end card. The intro and hook are fixed on the grid above.
 */
function timeline(pages) {
  const ev = [];
  let t = INTRO + HOOK;
  for (const pg of pages) {
    const n = Object.keys(pg.lines).length;
    ev.push({ k: 'title', t, i: ev.filter(e => e.k === 'title').length, stat: pg.stat });
    for (let i = 0; i < n; i++) ev.push({ k: 'tab', t: t + TITLE + i * tabLen(pg), n: i });
    t += pageLen(pg);
  }
  ev.push({ k: 'end', t });
  return { bpm: 60 / BEAT, intro: INTRO, hook: HOOK, duration: t + END, ev };
}

module.exports = { propsTikTok, timeline, SAFE: { top: TOP, bottom: 1500, right: L + CW } };
