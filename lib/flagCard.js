'use strict';

/**
 * lib/flagCard — one in-play flag as a 1080x1350 picture (owner, 28 Dec 2026).
 *
 * Replaces the square card in lib/discordCards, which opened on a lime band and
 * printed the flag's sentence above the same numbers as bars. This one is drawn
 * the way the homepage's first screen is: the two shirts cut along one
 * diagonal, the names and the score over them, and a dark panel with a lit
 * border holding ONE point. Each kind of flag has its own colour and its own
 * picture, so a reader knows what happened before reading a word:
 *
 *   red-card      ten figures against eleven, and the minutes left
 *   fav-trailing  the pre-kick-off chances, with the favourite lit
 *   pressure      every shot on target as a dot, the busier side lit
 *   goals-due     the goals the market expected, as empty slots
 *   drift         the flag's own sentence, nothing drawn
 *
 * Below it sits the question the flag raises ("Do favourites get back into it
 * from here?") with what really happened after earlier flags of the same kind,
 * counted by lib/flagHistory. A count of finished games, never a forecast for
 * this one, and it is left off when there are too few to mean anything.
 *
 * FACTS, NOT PICKS, unchanged from lib/inplayFlags: no live price, no edge, no
 * stake, no selection. Kit colours are drawn only inside the shirts.
 */

const fs = require('fs');
const path = require('path');
const { kitFor, _kit } = require('./discordCards');
const { h, text, svgImg, wordmark, C, fonts } = _kit;
const { clubDisplay, plainDashes } = require('./flagText');

const W = 1080, H = 1350, PAD = 56, HERO = 590;

const ACCENT = {
  'red-card': '#FF646B', 'fav-trailing': '#F49B62', pressure: '#EBBE5E', 'goals-due': '#46B6E8', drift: '#8B93FF',
};
const KICKER = {
  'red-card': 'Red card', 'fav-trailing': 'Favourite behind', pressure: 'One-way pressure',
  'goals-due': 'Goals expected, none yet', drift: 'Favourite drifting',
};
const accentFor = kind => ACCENT[kind] ?? ACCENT.pressure;
const rgba = (hex, a) => `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;

let displayFonts = null;
function allFonts() {
  if (!displayFonts) {
    const dir = path.dirname(require.resolve('@fontsource/unbounded/package.json'));
    displayFonts = ['latin', 'latin-ext'].flatMap(s => [500, 700, 800].map(weight => ({
      name: s === 'latin' ? 'Unbounded' : 'UnboundedExt', weight, style: 'normal',
      data: fs.readFileSync(path.join(dir, 'files', `unbounded-${s}-${weight}-normal.woff`)),
    })));
  }
  return [...fonts(), ...displayFonts];
}
const DISPLAY = 'Unbounded, UnboundedExt, Onest, OnestExt';
const big = (s, style) => text(s, { fontFamily: DISPLAY, fontWeight: 800, letterSpacing: -2, ...style });

// ── the shirts ──────────────────────────────────────────────────────────────
// The same drawing as eve-frontend components/board/rebuild/home/matchday/Shirt.

const BODY = 'M138 22 Q200 62 262 22 L318 44 Q352 60 368 104 L398 196 L330 222 L318 176 L322 440 L78 440 L82 176 L70 222 L2 196 L32 104 Q48 60 82 44Z';
const SLEEVES = 'M82 44 Q48 60 32 104 L2 196 L70 222 L82 176Z M318 44 Q352 60 368 104 L398 196 L330 222 L318 176Z';
let cloth = null;
const clothUri = () => (cloth ??= `data:image/png;base64,${fs.readFileSync(path.join(__dirname, 'assets', 'cloth.png')).toString('base64')}`);

function pattern(kind, f) {
  const v = (xs, w) => xs.map(x => `<rect x="${x}" width="${w}" height="440" fill="${f}"/>`).join('');
  if (kind === 'stripes') return v([62, 118, 174, 230, 286], 28);
  if (kind === 'wide') return v([40, 160, 280], 60);
  if (kind === 'hoops') return [70, 150, 230, 310, 390].map(y => `<rect y="${y}" width="400" height="40" fill="${f}"/>`).join('');
  if (kind === 'halves') return v([200], 200);
  if (kind === 'centre') return v([150], 100);
  if (kind === 'sleeves') return `<path d="${SLEEVES}" fill="${f}"/>`;
  return '';
}

function shirt(id, [kind, a, b]) {
  return `<defs><clipPath id="${id}"><path d="${BODY}"/></clipPath><linearGradient id="${id}g" x1="0" x2="1">`
    + '<stop offset=".1" stop-opacity=".42"/><stop offset=".34" stop-opacity="0"/><stop offset=".68" stop-opacity="0"/><stop offset=".95" stop-opacity=".46"/></linearGradient></defs>'
    + `<g clip-path="url(#${id})"><rect width="400" height="440" fill="${a}"/>${pattern(kind, b)}`
    + `<path d="M2 196 L70 222 L75 202 L8 176Z M398 196 L330 222 L325 202 L392 176Z" fill="${b}"/>`
    + `<image href="${clothUri()}" width="400" height="440" preserveAspectRatio="none"/><rect width="400" height="440" fill="url(#${id}g)"/>`
    + `<path d="M84 48 Q98 110 82 190 M316 48 Q302 110 318 190" fill="none" stroke="${C.page}" stroke-width="2.5" opacity=".42"/>`
    + `<path d="M138 22 Q200 62 262 22 L275 28 Q200 84 125 28Z" fill="${b}"/><path d="M138 22 Q200 62 262 22 L250 6 L150 6Z" fill="${C.page}"/></g>`;
}

function stage(match, colors) {
  const s = 2.05, home = kitFor(match.homeTeam, colors?.home), away = kitFor(match.awayTeam, colors?.away);
  const cut = [W * 0.58, W * 0.43];
  // Drawn to a PNG first: resvg drops a picture nested inside an SVG that is
  // itself an image, which silently loses the cloth folds.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${HERO}" viewBox="0 0 ${W} ${HERO}"><defs>
    <clipPath id="l"><path d="M0 0H${cut[0]}L${cut[1]} ${HERO}H0Z"/></clipPath>
    <clipPath id="r"><path d="M${cut[0] + 8} 0H${W}V${HERO}H${cut[1] + 8}Z"/></clipPath>
    <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset=".28" stop-color="${C.page}" stop-opacity="0"/><stop offset=".66" stop-color="${C.page}" stop-opacity=".78"/><stop offset=".96" stop-color="${C.page}"/></linearGradient></defs>
    <rect width="${W}" height="${HERO}" fill="${C.page}"/>
    <g clip-path="url(#l)"><rect width="${W}" height="${HERO}" fill="${C.tile}"/><g transform="translate(-120,74) rotate(-6 400 440) scale(${s})">${shirt('h', home)}</g></g>
    <g clip-path="url(#r)"><rect width="${W}" height="${HERO}" fill="${C.tile}"/><g transform="translate(400,74) rotate(6 400 440) scale(${s})">${shirt('a', away)}</g></g>
    <rect width="${W}" height="${HERO}" fill="url(#fade)"/></svg>`;
  const { Resvg } = require('@resvg/resvg-js');
  const png = new Resvg(svg).render().asPng();
  return { type: 'img', props: { src: `data:image/png;base64,${Buffer.from(png).toString('base64')}`, width: W, height: HERO,
    style: { position: 'absolute', top: 0, left: 0 } } };
}

const clockText = m => (m.period === 'HT' ? 'Half-time' : m.minute != null ? `${m.minute}'` : 'Live');
const darkPill = (...kids) => h('div', { alignItems: 'center', gap: 12, height: 56, padding: '0 24px', borderRadius: 28, backgroundColor: C.page }, ...kids);

/** Unbounded is wide: step the size down so a long name stays on one line. */
const fit = (s, max, width, per = 0.83) => Math.max(26, Math.min(max, Math.floor(width / (String(s).length * per))));

function scoreLine(name, goals, reds, lit, accent, size) {
  return h('div', { alignItems: 'center', justifyContent: 'space-between' },
    h('div', { alignItems: 'center', gap: 18 },
      big(name.toUpperCase(), { fontSize: size, color: C.ink, lineHeight: 1.1, whiteSpace: 'nowrap' }),
      ...Array.from({ length: Math.min(reds, 3) }, () => h('div', { width: 24, height: 34, borderRadius: 5, backgroundColor: ACCENT['red-card'] }))),
    big(goals ?? 0, { fontSize: 76, color: lit ? accent : C.ink, lineHeight: 1.1 }));
}

// ── one picture per flag ────────────────────────────────────────────────────

/** A club name beside its row: smaller before it is ever cut. */
const rowSize = s => Math.max(17, Math.min(27, Math.floor(265 / (s.length * 0.56))));
const label = (s, style) => text(s, { fontSize: 26, fontWeight: 500, color: C.mid, ...style });

function pressurePicture(m, side, accent, names) {
  const hs = m.stats?.home ?? {}, as = m.stats?.away ?? {};
  if (hs.shotsOn == null || as.shotsOn == null) return null;
  const row = (s, st) => {
    const on = s === side, n = Math.min(st.shotsOn, 11);
    return h('div', { alignItems: 'center', height: 58 },
      label(names[s], { width: 280, fontSize: rowSize(names[s]), whiteSpace: 'nowrap', color: on ? C.ink : C.mid, fontWeight: on ? 700 : 500 }),
      h('div', { gap: 10, flexGrow: 1 }, n === 0 ? h('div', { width: 38, height: 38, borderRadius: 19, border: `3px solid ${C.lit}` })
        : Array.from({ length: n }, () => h('div', { width: 38, height: 38, borderRadius: 19, backgroundColor: on ? accent : '#4A5058' }))),
      text(st.shotsOn, { fontFamily: DISPLAY, fontWeight: 700, fontSize: 34, color: on ? accent : C.mid }));
  };
  const xg = hs.xg != null && as.xg != null ? `, xG ${Number((side === 'home' ? hs : as).xg).toFixed(2)} to ${Number((side === 'home' ? as : hs).xg).toFixed(2)}` : '';
  return h('div', { flexDirection: 'column' }, row(side, side === 'home' ? hs : as),
    row(side === 'home' ? 'away' : 'home', side === 'home' ? as : hs), label(`Shots on target${xg}`, { fontSize: 23, color: C.low, marginTop: 10 }));
}

function chancePicture(m, side, accent, names) {
  if (!m.pre || ![m.pre.home, m.pre.draw, m.pre.away].every(Number.isFinite)) return null;
  const parts = [['home', names.home], ['draw', 'Draw'], ['away', names.away]];
  return h('div', { flexDirection: 'column' },
    h('div', { gap: 8 }, parts.map(([k]) => h('div', { flexGrow: m.pre[k] * 1000, flexBasis: 0, height: 72, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
      backgroundColor: k === side ? accent : C.lit },
      text(`${Math.round(m.pre[k] * 100)}%`, { fontFamily: DISPLAY, fontWeight: 700, fontSize: m.pre[k] < 0.13 ? 22 : 30, color: k === side ? C.page : C.mid })))),
    label(`Chance before kick-off: ${names.home}, draw, ${names.away}`, { fontSize: 23, color: C.low, marginTop: 18 }));
}

const FIGURE = '<circle cx="20" cy="11" r="9"/><path d="M6 24Q20 18 34 24L36 48H28V72H12V48H4Z"/>';
function menPicture(m, side, accent, names, reds) {
  const other = side === 'home' ? 'away' : 'home';
  const row = (s, off) => h('div', { alignItems: 'center', height: 72 },
    label(names[s], { width: 280, fontSize: rowSize(names[s]), whiteSpace: 'nowrap', color: s === side ? C.ink : C.mid, fontWeight: s === side ? 700 : 500 }),
    svgImg(600, 66, Array.from({ length: 11 }, (_, i) => `<g transform="translate(${i * 54},0) scale(.9)" ${i >= 11 - off
      ? `fill="none" stroke="${accent}" stroke-width="2.5" stroke-dasharray="5 5"` : `fill="${s === side ? '#FFFFFF' : '#6B727B'}"`}>${FIGURE}</g>`).join('')));
  return h('div', { flexDirection: 'column', gap: 6 }, row(side, reds[side]), row(other, reds[other]));
}

function slotsPicture(m, accent) {
  const n = Math.max(1, Math.min(6, Math.round(m.preGoals)));
  if (!Number.isFinite(m.preGoals)) return null;
  const shots = m.stats?.home?.shots != null && m.stats?.away?.shots != null ? m.stats.home.shots + m.stats.away.shots : null;
  return h('div', { flexDirection: 'column' },
    h('div', { gap: 20 }, Array.from({ length: n }, () => svgImg(108, 108, `<circle cx="54" cy="54" r="50" fill="${rgba(accent, 0.1)}" stroke="${accent}" stroke-width="4" stroke-dasharray="12 10"/>`))),
    label(shots != null ? `Goals so far: 0, from ${shots} shots` : 'Goals so far: 0', { fontSize: 23, color: C.low, marginTop: 18 }));
}

/** The one line the card is about. */
function headline(m, flag, names) {
  const s = flag.side, o = s === 'home' ? 'away' : 'home';
  const g = { home: Number(m.homeGoals), away: Number(m.awayGoals) };
  const score = s ? `${g[s]}-${g[o]}` : '';
  if (flag.kind === 'pressure') return g[s] === g[o] ? `All ${names[s]}. Still ${score}.` : `All ${names[s]}. Still behind.`;
  if (flag.kind === 'fav-trailing') return `${names[s]} were favourites. They're losing.`;
  if (flag.kind === 'red-card') {
    const left = 90 - Number(m.minute);
    const men = Math.max(11 - redCount(m, flag, s), 7);
    const word = { 10: 'ten', 9: 'nine', 8: 'eight', 7: 'seven' }[men];
    const state = g[s] > g[o] ? 'lead' : g[s] < g[o] ? 'trail' : 'are level';
    return m.minute != null && left > 1 ? `${names[s]} ${state} with ${word} men and ${left} minutes left.` : `${names[s]} ${state} with ${word} men.`;
  }
  if (flag.kind === 'goals-due' && Number.isFinite(m.preGoals)) return `${m.preGoals.toFixed(1)} goals expected. None yet.`;
  return flag.title;
}

function redCount(m, flag, side) {
  const events = (m.events ?? []).filter(e => e.kind === 'red' && e.side === side).length;
  const n = Math.max(events, Number(m.stats?.[side]?.reds) || 0);
  return flag.kind === 'red-card' && flag.side === side ? Math.max(n, 1) : n;
}

/** The question the flag raises, answered by finished games. */
function historyBlock(hist, accent) {
  if (!hist) return null;
  const share = hist.yes / hist.n;
  return h('div', { flexDirection: 'column', marginTop: 22, padding: '0 6px' },
    h('div', { justifyContent: 'space-between', alignItems: 'flex-end' },
      h('div', { flexDirection: 'column', maxWidth: 640 },
        text(hist.question, { fontSize: 32, fontWeight: 700, color: C.ink, letterSpacing: -0.5 }),
        text(hist.answer, { fontSize: 25, fontWeight: 500, color: C.mid, lineHeight: 1.35, marginTop: 8 })),
      h('div', { alignItems: 'baseline', gap: 10 },
        big(hist.yes, { fontSize: 58, color: accent, lineHeight: 1 }),
        text(`of ${hist.n}`, { fontSize: 28, fontWeight: 600, color: C.mid }))),
    h('div', { height: 12, borderRadius: 6, backgroundColor: C.lit, marginTop: 20 },
      h('div', { width: `${(share * 100).toFixed(1)}%`, borderRadius: 6, backgroundColor: accent })));
}

/**
 * match is an /api/inplay tracker row, flag one of its flags.
 * opts.colors   { home, away } lineups.team_colors, for clubs with no kit entry
 * opts.history  { question, answer, yes, n } from lib/flagHistory, or null
 */
async function flagCard(match, flag, opts = {}) {
  const accent = accentFor(flag.kind);
  const names = { home: clubDisplay(match.homeTeam), away: clubDisplay(match.awayTeam) };
  const reds = { home: redCount(match, flag, 'home'), away: redCount(match, flag, 'away') };
  const size = Math.min(fit(names.home, 66, 860 - reds.home * 46), fit(names.away, 66, 860 - reds.away * 46));
  const picture = flag.kind === 'pressure' ? pressurePicture(match, flag.side, accent, names)
    : flag.kind === 'fav-trailing' ? chancePicture(match, flag.side, accent, names)
      : flag.kind === 'red-card' && flag.side ? menPicture(match, flag.side, accent, names, reds)
        : flag.kind === 'goals-due' ? slotsPicture(match, accent) : null;
  const line = headline(match, flag, names);

  const tree = h('div', { flexDirection: 'column', width: W, height: H, backgroundColor: C.page, fontFamily: 'Onest, OnestExt', position: 'relative' },
    stage(match, opts.colors),
    h('div', { flexDirection: 'column', justifyContent: 'space-between', height: HERO - 14, padding: `36px ${PAD}px 22px`, flexShrink: 0 },
      h('div', { justifyContent: 'space-between', alignItems: 'center' },
        h('div', { gap: 12 },
          h('div', { alignItems: 'center', gap: 12, height: 56, padding: '0 24px', borderRadius: 28, backgroundColor: '#FFFFFF' },
            h('div', { width: 14, height: 14, borderRadius: 7, backgroundColor: C.red }),
            text(clockText(match), { fontSize: 28, fontWeight: 800, color: C.page })),
          match.league ? darkPill(text(match.league, { fontSize: 26, fontWeight: 600, color: C.ink, maxWidth: 420, whiteSpace: 'nowrap', overflow: 'hidden' })) : null),
        darkPill(wordmark(24, '#FFFFFF'))),
      h('div', { flexDirection: 'column' },
        scoreLine(names.home, match.homeGoals, reds.home, flag.side === 'home', accent, size),
        scoreLine(names.away, match.awayGoals, reds.away, flag.side === 'away', accent, size))),
    h('div', { flexDirection: 'column', flexGrow: 1, padding: `0 ${PAD}px 36px` },
      // The panel: a dark card inside a lit border, one stop of white at the corner.
      h('div', { padding: 3, borderRadius: 40, backgroundImage: `linear-gradient(115deg, ${rgba(accent, 0.25)} 0%, ${rgba(accent, 0.45)} 55%, #FFFFFF 78%, ${accent} 88%, ${rgba(accent, 0.5)} 100%)` },
        h('div', { flexDirection: 'column', flexGrow: 1, borderRadius: 37, backgroundColor: C.card, padding: '28px 36px 28px' },
          h('div', {}, text(KICKER[flag.kind] ?? flag.title, { fontSize: 25, fontWeight: 800, color: C.page, backgroundColor: accent, borderRadius: 24, padding: '9px 22px' })),
          big(line, { fontSize: line.length > 46 ? 40 : 46, fontWeight: 700, color: C.ink, lineHeight: 1.18, marginTop: 20 }),
          picture ? h('div', { flexDirection: 'column', marginTop: 24 }, picture)
            : text(plainDashes(flag.detail ?? ''), { fontSize: 31, color: C.mid, lineHeight: 1.35, marginTop: 20 }))),
      historyBlock(opts.history, accent),
      h('div', { flexGrow: 1 }),
      h('div', { height: 86, borderRadius: 28, backgroundColor: accent, alignItems: 'center', justifyContent: 'space-between', padding: '0 34px', flexShrink: 0 },
        text('See what happens next', { fontFamily: DISPLAY, fontWeight: 700, fontSize: 30, letterSpacing: -1, color: C.page }),
        text('maxedge.live/in-play', { fontSize: 30, fontWeight: 700, color: C.page })),
      text('18+ | GamCare 0808 8020 133 | Live match facts, not advice', { fontSize: 22, color: C.low, marginTop: 20, justifyContent: 'center' })));

  return toPng(tree);
}

async function toPng(tree) {
  const { default: satori } = await import('satori');
  const { Resvg } = require('@resvg/resvg-js');
  const svg = await satori(tree, { width: W, height: H, fonts: allFonts() });
  return new Resvg(svg, { fitTo: { mode: 'width', value: W } }).render().asPng();
}

module.exports = { flagCard, headline, accentFor, KICKER, ACCENT };

// Shared with lib/flagResultCard, so a flag and its follow-up cannot drift apart.
module.exports._parts = { W, H, PAD, HERO, DISPLAY, rgba, big, label, stage, darkPill, fit, scoreLine, historyBlock, toPng };
