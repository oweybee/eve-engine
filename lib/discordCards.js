'use strict';

/**
 * lib/discordCards — the hit-rate, market-pulse and edge-table digests drawn
 * as PNG cards, plus the in-play flag.
 *
 * Discord cannot colour text in an embed, and the phone app ignores coloured
 * code blocks. An image is the only way to get the brand palette onto every
 * device, and the same PNG can go to X unchanged.
 *
 * Satori lays the card out (flexbox), resvg turns the SVG into a PNG. Both are
 * pure JS / prebuilt binaries, so the GitHub runner needs nothing installed.
 *
 * Content comes from lib/discordDigest (the same selection the text cards
 * use), so the image can never show something the text version would not.
 *
 * REDRAWN 10 Dec 2026 (owner) in the current site kit, so a digest reads as
 * the same product as maxedge.live:
 *   - grounds and hairlines from the sleek pass (eve-frontend styles/tokens.css,
 *     4 Dec): #0B0D10 page, #111317 card, #181B20 nested, #1F2228 line;
 *   - the green bar (#ADEA82) with the black cut-E wordmark as the masthead,
 *     the same as the in-play flag card;
 *   - THE EDGE CUT (4 Nov): every card and tile is an octagon, 45°, at the
 *     site's own sizes (12px cards, 6px tiles). Satori has no corner-shape,
 *     so each corner is a small SVG patch in the ground colour with the
 *     diagonal hairline drawn on it;
 *   - the metallic white fade on the headline, and the green fill gradient
 *     on a hit, from the same sleek-pass stops;
 *   - club kit discs, never crests or initials (owner rule, 22 Oct).
 * No glow anywhere (owner dislikes glow effects, 7 Oct).
 */

const fs = require('fs');
const path = require('path');

const C = {
  page: '#0B0D10', card: '#111317', tile: '#181B20', chip: '#22262C',
  border: '#1F2228', soft: '#15181C', lit: '#2A2E35', track: '#22262C',
  ink: '#FFFFFF', mid: '#BCC0C5', low: '#9DA1A6', dim: '#8E9197',
  green: '#99EC72', yellow: '#FFF478', red: '#FF3C46', miss: '#FF646B',
  bar: '#ADEA82', barInk: '#080A0C',
  fillHi: '#B9F494', fillLo: '#73C84D', metalLo: '#B4BAC2', brandMetalHi: '#D6F9C2', brandMetalLo: '#6FBF4C',
};
const FOOT = '18+  ·  Information only, we never place bets';

let fontsCache = null;
function fonts() {
  if (fontsCache) return fontsCache;
  const dir = path.dirname(require.resolve('@fontsource/onest/package.json'));
  // The two subsets go in under different names so Satori falls back from one
  // to the other per glyph (ğ, ţ, ő live in latin-ext; same-name entries clash).
  const f = (subset, weight) => ({
    name: subset === 'latin' ? 'Onest' : 'OnestExt', weight, style: 'normal',
    data: fs.readFileSync(path.join(dir, 'files', `onest-${subset}-${weight}-normal.woff`)),
  });
  fontsCache = [400, 500, 600, 700, 800].flatMap(w => [f('latin', w), f('latin-ext', w)]);
  return fontsCache;
}

// Tiny element helper so the layout reads like markup.
const h = (type, style, ...children) => ({
  type, props: { style: { display: 'flex', ...style }, children: children.flat().filter(c => c != null && c !== false) },
});
const text = (s, style) => h('div', style, String(s));

const ukTime = iso => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(iso));
const ukDay = (d = new Date()) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short',
}).format(d);

/** An inline SVG as an image of a fixed size. */
const svgImg = (w, ht, inner, style = {}) => ({ type: 'img', props: {
  src: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${ht}" viewBox="0 0 ${w} ${ht}">${inner}</svg>`),
  width: w, height: ht, style: { flexShrink: 0, ...style } } });

// ── the edge cut ────────────────────────────────────────────────────────────

/**
 * Four corner patches that turn a 1px-bordered box into the site's octagon.
 * Each patch sits over the box's own border (top/left -1) and paints the
 * outside triangle in the ground the box stands on, then the diagonal in the
 * box's line colour. So the box underneath stays an ordinary flex container.
 */
function corners(cut, ground, line) {
  const k = cut + 1;
  const draw = `<path d="M0 0H${k}L0 ${k}Z" fill="${ground}"/>`
    + `<path d="M${k} 0.75L0.75 ${k}" stroke="${line}" stroke-width="1.3" fill="none"/>`;
  const at = {
    tl: ['', { top: -1, left: -1 }],
    tr: [`translate(${k},0) scale(-1,1)`, { top: -1, right: -1 }],
    bl: [`translate(0,${k}) scale(1,-1)`, { bottom: -1, left: -1 }],
    br: [`translate(${k},${k}) scale(-1,-1)`, { bottom: -1, right: -1 }],
  };
  return Object.values(at).map(([tf, pos]) =>
    svgImg(k, k, `<g transform="${tf}">${draw}</g>`, { position: 'absolute', ...pos }));
}

/**
 * A card: octagon, hairline, and the sleek pass's lit top edge. The brushed
 * sheen is left off on purpose: the corner patches of anything nested inside
 * must match the ground exactly, and a gradient ground has no one colour.
 */
function cutCard(style, ...children) {
  const { cut = 12, ground = C.page, line = C.border, bg = C.card, lit = true, ...rest } = style;
  return h('div', {
    position: 'relative', flexDirection: 'column', backgroundColor: bg,
    border: `1px solid ${line}`, ...(lit ? { borderTopColor: C.lit } : {}), ...rest,
  }, ...children, ...corners(cut, ground, line));
}

/** A small cut chip (6px) with its own fill. */
function chip(label, { bg, ink, ground, line = bg, size = 20, weight = 700, pad = '8px 16px', spacing = 2 } = {}) {
  return h('div', { position: 'relative', backgroundColor: bg, border: `1px solid ${line}`, padding: pad, alignItems: 'center' },
    text(label, { color: ink, fontSize: size, fontWeight: weight, letterSpacing: spacing, lineHeight: 1 }),
    ...corners(6, ground, line));
}

/** The metallic fade the homepage headline wears, on white or green type. */
function metal(s, size, { green = false, weight = 800, spacing = -1.5, style = {} } = {}) {
  const [hi, lo] = green ? [C.brandMetalHi, C.brandMetalLo] : [C.ink, C.metalLo];
  return text(s, {
    fontSize: size, fontWeight: weight, letterSpacing: spacing, lineHeight: 1,
    backgroundImage: `linear-gradient(180deg, ${hi} 0%, ${lo} 100%)`,
    backgroundClip: 'text', color: 'transparent', ...style,
  });
}

// ── shell ───────────────────────────────────────────────────────────────────
//
// REDRAWN PORTRAIT, 10 Dec 2026 (owner). The 1800px landscape cards read on a
// desktop and nowhere else: Discord on a phone draws an image at the screen's
// width, so an 1800px card shrank to ~22% and every label landed at ~4px. Most
// of this audience reads on a phone, and the same PNG goes to X and Instagram,
// whose feeds favour 4:5. So every digest is 1080 x 1350, one idea per card,
// and nothing is set smaller than 24px (about 8px on a 390px phone). A card
// shows the strongest few items in full rather than every item small; the
// rest are counted and pointed at the site.

const W = 1080;
const H = 1350;
const PAD = 64;
const INNER = W - PAD * 2;
const T = { hero: 136, title: 78, name: 52, row: 34, body: 28, meta: 25 };

function masthead(kicker, title, sub) {
  return [
    h('div', { height: 96, backgroundColor: C.bar, alignItems: 'center', justifyContent: 'space-between', padding: `0 ${PAD}px`, flexShrink: 0 },
      wordmark(32, C.barInk),
      chip(kicker, { bg: C.barInk, ink: C.bar, ground: C.bar, size: 22, pad: '12px 20px', spacing: 3 })),
    h('div', { flexDirection: 'column', padding: `40px ${PAD}px 30px`, flexShrink: 0 },
      metal(title, T.title, { spacing: -2.5 }),
      text(sub, { color: C.low, fontSize: T.meta, marginTop: 16, lineHeight: 1.3 })),
  ];
}

function footer(more = null) {
  return h('div', { flexDirection: 'column', marginTop: 'auto', flexShrink: 0 },
    more ? h('div', { padding: `0 ${PAD}px 22px` }, text(more, { color: C.mid, fontSize: T.meta })) : null,
    h('div', { justifyContent: 'space-between', alignItems: 'center', margin: `0 ${PAD}px`, padding: '24px 0 34px', borderTop: `1px solid ${C.border}` },
      text(FOOT, { color: C.dim, fontSize: 24 }),
      text('maxedge.live', { color: C.ink, fontSize: 26, fontWeight: 800 })));
}

const page = (...children) => h('div', {
  flexDirection: 'column', width: W, height: H, backgroundColor: C.page, fontFamily: 'Onest, OnestExt',
}, ...children);

async function render(tree, height = H, width = W) {
  const { default: satori } = await import('satori');
  const { Resvg } = require('@resvg/resvg-js');
  const svg = await satori(tree, { width, height, fonts: fonts() });
  return new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
}

// ── shared marks ────────────────────────────────────────────────────────────

const pct = x => `${Math.round(x * 100)}%`;
const ellipsis = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };

/** Each market wears its own colour, so a row is read by colour before text. */
const MARKET_TINT = { over25: C.green, btts: '#D3F250', under25: '#FFB547' };
const TINTS = [C.green, '#D3F250', '#FFB547', '#5CF0B0', '#FF8A4C', '#9FD8FF', '#F2A8FF'];
const tintFor = (key, i = 0) => MARKET_TINT[key] ?? TINTS[i % TINTS.length];

/**
 * A run of games as blocks, oldest to newest: a full block in the market's
 * colour where it happened, a low stub where it did not.
 */
function runBlocks(hits, { color, w = 38, gap = 7, ht = 44 } = {}) {
  const stub = Math.max(6, Math.round(ht * 0.2));
  const c = Math.max(3, Math.round(w * 0.16));
  const width = hits.length * w + Math.max(0, hits.length - 1) * gap;
  const shape = (x, y, bw, bh) => `M${x + c} ${y}H${x + bw - c}L${x + bw} ${y + c}V${y + bh}H${x}V${y + c}Z`;
  const bars = hits.map((hit, i) => {
    const x = i * (w + gap);
    return hit
      ? `<path d="${shape(x, 0, w, ht)}" fill="${color}"/>`
      : `<rect x="${x}" y="${ht - stub}" width="${w}" height="${stub}" fill="${C.track}"/>`;
  }).join('');
  return svgImg(Math.max(width, 1), ht, bars);
}

const koChip = (iso, ground) => chip(ukTime(iso), { bg: C.chip, ink: C.ink, ground, size: 24, weight: 700, pad: '9px 14px', spacing: 0.5 });
const tag = (label, color, ground, size = 22) => chip(String(label).toUpperCase(), { bg: color, ink: C.barInk, ground, size, pad: '10px 16px', spacing: 1.5 });
const kicker = (s, color = C.low) => text(s, { color, fontSize: 22, fontWeight: 800, letterSpacing: 4 });

const drawDisc = size => svgImg(size, size,
  `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 2}" fill="${C.chip}" stroke="${C.lit}" stroke-width="2"/>`
  + `<path d="M${size * 0.32} ${size * 0.42}H${size * 0.68}M${size * 0.32} ${size * 0.58}H${size * 0.68}" stroke="${C.mid}" stroke-width="${Math.max(2, size / 14)}" stroke-linecap="round"/>`);
const sideBadge = (name, size) => (name === 'Draw' ? drawDisc(size) : badgeImg(name, size));

/** A colour notch on the left of a list row: the cut-E edge, filled. */
const notch = (color, ht = 64) => svgImg(10, ht, `<path d="M0 0H10V${ht - 10}L0 ${ht}Z" fill="${color}"/>`);

/** A list card: rows divided by hairlines inside one cut card. */
function listCard(rows) {
  return cutCard({ margin: `0 ${PAD}px`, padding: '8px 32px' },
    rows.map((r, i) => h('div', { alignItems: 'center', gap: 22, height: 112, borderTop: i ? `1px solid ${C.soft}` : 'none' }, ...r)));
}

const sectionHead = (label, aside) => h('div', { alignItems: 'center', justifyContent: 'space-between', padding: `34px ${PAD}px 18px` },
  kicker(label), aside ? text(aside, { color: C.low, fontSize: T.meta }) : null);

/** The trailing line under a short list: how many more, and where they are. */
const moreLine = (n, noun) => (n > 0 ? `+ ${n} more ${noun} on maxedge.live` : null);

// ── hit rates: today's trends ───────────────────────────────────────────────
//
// The day's strongest shared trend, drawn in full: both clubs' last ten games
// as blocks. Beneath it a short leaderboard of the next strongest, one line
// each, so the card answers "which games share a pattern, and how strongly"
// in two glances.

const LIST_MAX = 3;

function shareOf(f, field) {
  const hits = (f.h?.[field] ?? 0) + (f.a?.[field] ?? 0);
  const games = (f.h?.n ?? 0) + (f.a?.n ?? 0);
  return { hits, games, share: games ? hits / games : 0 };
}

function clubRun(name, form, field, color) {
  return h('div', { alignItems: 'center', gap: 18, marginTop: 22 },
    badgeImg(name, 48),
    text(name, { color: C.ink, fontSize: T.body, fontWeight: 700, width: 236, ...ellipsis }),
    runBlocks(form.seq[field], { color, w: 38, gap: 7, ht: 44 }),
    text(`${form[field]}/${form.n}`, { color, fontSize: 30, fontWeight: 800, marginLeft: 'auto' }));
}

function trendHero(x) {
  const { f, s, hits, games, share } = x;
  const home = f.home_team?.name ?? 'Home', away = f.away_team?.name ?? 'Away';
  return cutCard({ cut: 16, margin: `0 ${PAD}px`, padding: '32px 34px 34px' },
    h('div', { alignItems: 'center', justifyContent: 'space-between' },
      h('div', { alignItems: 'center', gap: 14 }, tag(s.title, s.color, C.card), koChip(f.kickoff_at, C.card)),
      kicker('TOP TREND', s.color)),
    h('div', { alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 26, gap: 24 },
      h('div', { flexDirection: 'column', maxWidth: 520 },
        text(home, { color: C.ink, fontSize: T.name, fontWeight: 800, letterSpacing: -1.5, lineHeight: 1.05 }),
        text(`v ${away}`, { color: C.mid, fontSize: 40, fontWeight: 700, letterSpacing: -1, lineHeight: 1.1, marginTop: 4 })),
      h('div', { flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 },
        text(pct(share), { color: s.color, fontSize: T.hero, fontWeight: 800, letterSpacing: -7, lineHeight: 0.9 }),
        text(`${hits} of their last ${games}`, { color: C.mid, fontSize: T.meta, marginTop: 8 }))),
    h('div', { height: 1, backgroundColor: C.border, marginTop: 28 }),
    clubRun(home, f.h, s.field, s.color),
    clubRun(away, f.a, s.field, s.color));
}

function trendRow(x) {
  const { f, s, hits, games, share } = x;
  const home = f.home_team?.name ?? 'Home', away = f.away_team?.name ?? 'Away';
  return [
    notch(s.color),
    h('div', { flexDirection: 'column', width: 640 },
      text(`${home} v ${away}`, { color: C.ink, fontSize: T.row, fontWeight: 800, letterSpacing: -0.5, width: 640, ...ellipsis }),
      h('div', { alignItems: 'center', gap: 12, marginTop: 6 },
        text(s.title, { color: s.color, fontSize: T.meta, fontWeight: 700 }),
        text(`·  ${ukTime(f.kickoff_at)}`, { color: C.low, fontSize: T.meta }))),
    h('div', { flexDirection: 'column', alignItems: 'flex-end', marginLeft: 'auto' },
      text(pct(share), { color: s.color, fontSize: 50, fontWeight: 800, letterSpacing: -2, lineHeight: 1 }),
      text(`${hits}/${games}`, { color: C.low, fontSize: 24, marginTop: 4 })),
  ];
}

/** sections: [{ title, field, list }] from discordDigest.trendSections */
async function trendsCard(sections, { now = new Date() } = {}) {
  const all = sections.flatMap((s, i) => s.list.map(f => ({ f, s: { ...s, color: tintFor(s.field, i) }, ...shareOf(f, s.field) })))
    .sort((a, b) => b.share - a.share || b.hits - a.hits);
  const [top, ...rest] = all;
  const shown = rest.slice(0, LIST_MAX);
  const tree = page(
    ...masthead(`HIT RATES · ${ukDay(now).toUpperCase()}`, "Today's trends",
      "Games where both clubs share a pattern over their last 10. Kick-offs UK time."),
    top ? trendHero(top) : null,
    shown.length ? sectionHead('ALSO TRENDING', 'both clubs, last 20 games') : null,
    shown.length ? listCard(shown.map(trendRow)) : null,
    footer(moreLine(rest.length - shown.length, rest.length - shown.length === 1 ? 'game' : 'games')));
  return render(tree);
}

// ── hit rates: players ──────────────────────────────────────────────────────

function playerHero(x) {
  const { p, title, color } = x;
  return cutCard({ cut: 16, margin: `0 ${PAD}px`, padding: '32px 34px 34px' },
    h('div', { alignItems: 'center', justifyContent: 'space-between' },
      h('div', { alignItems: 'center', gap: 14 }, tag(title, color, C.card), koChip(p.kickoff_at, C.card)),
      kicker('IN FORM', color)),
    h('div', { alignItems: 'center', justifyContent: 'space-between', marginTop: 26, gap: 24 },
      h('div', { alignItems: 'center', gap: 20, flexShrink: 1, minWidth: 0 },
        badgeImg(p.team, 76),
        h('div', { flexDirection: 'column', maxWidth: 470 },
          text(p.name, { color: C.ink, fontSize: T.name, fontWeight: 800, letterSpacing: -1.5, lineHeight: 1.05 }),
          text(`${p.team} v ${p.opponent}`, { color: C.mid, fontSize: T.body, marginTop: 8, lineHeight: 1.2 }))),
      h('div', { flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 },
        text(`${p.hits}/${p.games}`, { color, fontSize: 120, fontWeight: 800, letterSpacing: -6, lineHeight: 0.9 }),
        text('last games played', { color: C.mid, fontSize: T.meta, marginTop: 8 }))),
    h('div', { height: 1, backgroundColor: C.border, marginTop: 28 }),
    h('div', { marginTop: 26 }, runBlocks(p.run, { color, w: Math.floor((INNER - 68 - 9 * 10) / Math.max(1, p.run.length)), gap: 10, ht: 64 })));
}

function playerRow(x) {
  const { p, title, color } = x;
  return [
    notch(color),
    badgeImg(p.team, 52),
    h('div', { flexDirection: 'column', width: 560 },
      text(p.name, { color: C.ink, fontSize: T.row, fontWeight: 800, letterSpacing: -0.5, width: 560, ...ellipsis }),
      h('div', { alignItems: 'center', gap: 12, marginTop: 6 },
        text(title, { color, fontSize: T.meta, fontWeight: 700 }),
        text(`·  ${p.team} v ${p.opponent}`, { color: C.low, fontSize: T.meta, width: 330, ...ellipsis }))),
    h('div', { flexDirection: 'column', alignItems: 'flex-end', marginLeft: 'auto' },
      text(`${p.hits}/${p.games}`, { color, fontSize: 50, fontWeight: 800, letterSpacing: -2, lineHeight: 1 }),
      p.status === 'doubt'
        ? text('DOUBT', { color: '#FFB547', fontSize: 22, fontWeight: 800, letterSpacing: 2, marginTop: 6 })
        : text(ukTime(p.kickoff_at), { color: C.low, fontSize: 24, marginTop: 4 })),
  ];
}

/** When the injury list for this slate was last read, in words a reader can check. */
function teamNewsLine(checkedAt, now) {
  const t = checkedAt ? new Date(checkedAt) : null;
  if (!t || Number.isNaN(t.getTime())) return 'No injury list for these games yet: check team news before kick-off';
  const hours = (now - t) / 3600000;
  const when = `${ukDay(t)} ${ukTime(t.toISOString())}`;
  return hours > 12
    ? `Injury list last checked ${when}: check team news before kick-off`
    : `Injured and suspended players left off · team news checked ${when}`;
}

/**
 * sections: [{ title, list }] from discordDigest.playerSections, AFTER
 * applyAvailability: players ruled out are already gone. A doubt is never the
 * headline player, and every card says when the injury list was last read.
 */
async function playersCard(sections, { now = new Date(), checkedAt } = {}) {
  const all = sections.flatMap((s, i) => s.list.map(p => ({ p, title: s.title, color: tintFor(null, i), share: p.games ? p.hits / p.games : 0 })))
    .sort((a, b) => b.share - a.share || b.p.games - a.p.games);
  const topIdx = all.findIndex(x => x.p.status !== 'doubt');
  const top = topIdx >= 0 ? all[topIdx] : null;
  const rest = all.filter((x, i) => i !== topIdx);
  const shown = rest.slice(0, LIST_MAX);
  const tree = page(
    ...masthead(`HIT RATES · ${ukDay(now).toUpperCase()}`, 'Players on a run',
      "Each player's last 10 games played, oldest to newest. Kick-offs UK time."),
    top ? playerHero(top) : null,
    shown.length ? sectionHead('ALSO ON A RUN', 'last 10 games played') : null,
    shown.length ? listCard(shown.map(playerRow)) : null,
    h('div', { padding: `18px ${PAD}px 0` }, text(teamNewsLine(checkedAt, now), { color: C.mid, fontSize: 24 })),
    footer(moreLine(rest.length - shown.length, rest.length - shown.length === 1 ? 'player' : 'players')));
  return render(tree);
}

// ── market pulse: movers ────────────────────────────────────────────────────
//
// The day's biggest price move as a chart you can read without a legend:
// where it opened, where it is now, and the line between. Under it the next
// biggest moves, each with its own small slope, green for a price coming in
// and yellow for one drifting out.

const svgIcon = (d, fill, size) => ({
  type: 'svg', props: { width: size, height: size, viewBox: '0 0 24 24', children: [{ type: 'path', props: { d, fill } }] },
});
const tri = (up, fill, size = 18) => svgIcon(up ? 'M12 4 L22 20 L2 20 Z' : 'M2 4 L22 4 L12 20 Z', fill, size);
const arrow = (fill, size = 22) => svgIcon('M2 11 H17 L12 6 L13.5 4.5 L21 12 L13.5 19.5 L12 18 L17 13 H2 Z', fill, size);
const moveColor = m => (m.move > 0 ? C.yellow : C.green);

/** Open to now as a slope; steepness is the move against the day's biggest. */
function slope(move, max, color, w, ht, { dots = true } = {}) {
  const up = move > 0;
  const k = max ? Math.min(1, Math.abs(move) / max) : 0;
  const pad = 10, span = (ht - pad * 2) * (0.25 + 0.75 * k);
  const y0 = up ? ht - pad : pad, y1 = up ? ht - pad - span : pad + span;
  const x0 = pad, x1 = w - pad;
  return svgImg(w, ht,
    `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0.30"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>`
    + `<path d="M${x0} ${y0}L${x1} ${y1}L${x1} ${ht}L${x0} ${ht}Z" fill="url(#s)"/>`
    + `<path d="M${x0} ${y0}L${x1} ${y1}" stroke="${color}" stroke-width="${dots ? 5 : 4}" fill="none" stroke-linecap="round"/>`
    + (dots ? `<circle cx="${x0}" cy="${y0}" r="8" fill="${C.card}" stroke="${C.mid}" stroke-width="3"/><circle cx="${x1}" cy="${y1}" r="10" fill="${color}"/>` : ''));
}

function moverHero(m, max) {
  const up = m.move > 0, color = moveColor(m);
  return cutCard({ cut: 16, margin: `0 ${PAD}px`, padding: '30px 34px 26px' },
    h('div', { alignItems: 'center', justifyContent: 'space-between' },
      h('div', { alignItems: 'center', gap: 14 }, tag(up ? 'Drifted' : 'Shortened', color, C.card), koChip(m.kickoff_at, C.card)),
      kicker('BIGGEST MOVE', color)),
    h('div', { alignItems: 'center', justifyContent: 'space-between', marginTop: 26, gap: 20 },
      h('div', { alignItems: 'center', gap: 20, minWidth: 0 },
        sideBadge(m.side, 76),
        h('div', { flexDirection: 'column', maxWidth: 440 },
          text(m.side, { color: C.ink, fontSize: T.name, fontWeight: 800, letterSpacing: -1.5, lineHeight: 1.05 }),
          text(m.vs, { color: C.mid, fontSize: T.body, marginTop: 8 }))),
      h('div', { alignItems: 'center', gap: 8, flexShrink: 0 },
        tri(up, color, 40),
        text(pct(Math.abs(m.move)), { color, fontSize: 124, fontWeight: 800, letterSpacing: -6, lineHeight: 0.9 }))),
    h('div', { marginTop: 18 }, slope(m.move, max, color, INNER - 68, 84)),
    h('div', { justifyContent: 'space-between', marginTop: 10 },
      h('div', { flexDirection: 'column' }, kicker('OPENED'), text(m.open.toFixed(2), { color: C.mid, fontSize: 40, fontWeight: 700, marginTop: 2 })),
      h('div', { flexDirection: 'column', alignItems: 'flex-end' }, kicker('NOW', color), text(m.now.toFixed(2), { color: C.ink, fontSize: 46, fontWeight: 800 }))));
}

function moverRow(m, max) {
  const up = m.move > 0, color = moveColor(m);
  return [
    sideBadge(m.side, 52),
    h('div', { flexDirection: 'column', width: 390 },
      text(m.side, { color: C.ink, fontSize: T.row, fontWeight: 800, letterSpacing: -0.5, width: 390, ...ellipsis }),
      text(`${m.vs}  ·  ${ukTime(m.kickoff_at)}`, { color: C.low, fontSize: T.meta, marginTop: 6, width: 390, ...ellipsis })),
    slope(m.move, max, color, 130, 64, { dots: false }),
    h('div', { flexDirection: 'column', alignItems: 'flex-end', marginLeft: 'auto' },
      h('div', { alignItems: 'center', gap: 6 },
        tri(up, color, 20),
        text(pct(Math.abs(m.move)), { color, fontSize: 42, fontWeight: 800, letterSpacing: -1.5, lineHeight: 1 })),
      h('div', { alignItems: 'center', gap: 6, marginTop: 6 },
        text(m.open.toFixed(2), { color: C.low, fontSize: 24 }),
        arrow(C.low, 18),
        text(m.now.toFixed(2), { color: C.ink, fontSize: 24, fontWeight: 700 }))),
  ];
}

/** groups: { shortened: [...], drifted: [...] } rows from discordDigest.moverRows */
async function moversCard({ shortened, drifted }, { now = new Date() } = {}) {
  const all = [...shortened, ...drifted].sort((a, b) => Math.abs(b.move) - Math.abs(a.move));
  const max = Math.abs(all[0]?.move ?? 0);
  const [top, ...rest] = all;
  const shown = rest.slice(0, LIST_MAX);
  const legend = h('div', { alignItems: 'center', gap: 18 },
    h('div', { alignItems: 'center', gap: 8 }, tri(false, C.green, 18), text('came in', { color: C.mid, fontSize: 24 })),
    h('div', { alignItems: 'center', gap: 8 }, tri(true, C.yellow, 18), text('drifted', { color: C.mid, fontSize: 24 })));
  const tree = page(
    ...masthead(`MARKET PULSE · ${ukDay(now).toUpperCase()}`, 'Biggest price moves',
      'Match-result price across 3+ bookmakers, open to now. A move is where the money went, not who will win.'),
    top ? moverHero(top, max) : null,
    shown.length ? h('div', { alignItems: 'center', justifyContent: 'space-between', padding: `34px ${PAD}px 18px` }, kicker('ALSO MOVING'), legend) : null,
    shown.length ? listCard(shown.map(m => moverRow(m, max))) : null,
    footer(moreLine(rest.length - shown.length, rest.length - shown.length === 1 ? 'move' : 'moves')));
  return render(tree);
}

// ── edge table ──────────────────────────────────────────────────────────────
//
// Ten clubs on one axis: the five furthest ahead of their own closing price
// and the five furthest behind it, with one bar each growing either side of a
// centre line. The headline counts sit above it, because the honest finding
// of this table is how few clubs stand out from luck.

const EDGE_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const dayMonth = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? '')); return m ? `${Number(m[3])} ${EDGE_MONTHS[Number(m[2]) - 1]}` : 'the latest round'; };
const sgn = (x, dp = 1) => `${x >= 0 ? '+' : '-'}${Math.abs(x).toFixed(dp)}`;

const ZONE = 300;

function divergeBar(v, max) {
  const half = ZONE / 2;
  const pos = v >= 0, color = pos ? C.green : C.miss;
  const len = Math.max(8, Math.round(Math.min(1, Math.abs(v) / (max || 1)) * (half - 6)));
  const x = pos ? half : half - len;
  const d = pos ? `M${x} 6H${x + len - 8}L${x + len} 14V34H${x}Z` : `M${x + 8} 6H${x + len}V34H${x}V14Z`;
  return svgImg(ZONE, 40,
    `<rect x="${half - 1.5}" y="0" width="3" height="40" fill="${C.lit}"/><path d="${d}" fill="${color}"/>`);
}

function edgeRow(t, rank, label, max) {
  const pos = t.edgePoints >= 0;
  const clear = Math.abs(t.z ?? 0) >= 2; // brighter units where the club is past 2 standard errors
  return h('div', { alignItems: 'center', height: 62, gap: 16 },
    text(`${rank}`, { color: C.dim, fontSize: 24, fontWeight: 700, width: 46, justifyContent: 'flex-end', flexShrink: 0 }),
    badgeImg(t.team, 44),
    text(t.team, { color: C.ink, fontSize: 30, fontWeight: 800, letterSpacing: -0.5, width: 300, flexShrink: 0, ...ellipsis }),
    divergeBar(t.edgePoints, max),
    h('div', { alignItems: 'baseline', gap: 16, marginLeft: 'auto' },
      text(`${sgn(t.profitUnits, 1)}u`, { color: clear ? C.mid : C.low, fontSize: 24, width: 84, justifyContent: 'flex-end' }),
      text(sgn(t.edgePoints), { color: pos ? C.green : C.miss, fontSize: 36, fontWeight: 800, letterSpacing: -1, width: 80, justifyContent: 'flex-end' })));
}

function stat(value, label, color = C.ink) {
  return h('div', { flexDirection: 'column', flex: 1 },
    text(value, { color, fontSize: 64, fontWeight: 800, letterSpacing: -2.5, lineHeight: 1 }),
    text(label, { color: C.low, fontSize: 24, marginTop: 8, lineHeight: 1.2 }));
}

/** s from lib/edgeTable.edgeSummary. `finding` is accepted and not drawn: the stat row states it. */
async function edgeCard(s, { season, label, finding, now = new Date() }) {
  const top = s.top.slice(0, 5), bottom = s.bottom.slice(0, 5);
  const max = Math.max(...[...top, ...bottom].map(t => Math.abs(t.edgePoints)), 0);
  const between = Math.max(0, s.ranked - top.length - bottom.length);
  const tree = page(
    ...masthead(`EDGE TABLE · ${season}`, 'Beating the close',
      `Wins above or below each club's own fair closing price, to ${dayMonth(s.throughDate)}.`),
    h('div', { gap: 28, margin: `0 ${PAD}px`, padding: '0 0 28px', borderBottom: `1px solid ${C.border}` },
      stat(String(s.ranked), 'clubs ranked'),
      stat(String(s.clearNominal ?? 0), 'past 2 standard errors', C.green),
      stat(`~${Math.round(Number(s.expectedByChance ?? 0))}`, 'expected from luck alone', C.mid)),
    h('div', { flexDirection: 'column', margin: `0 ${PAD}px`, paddingTop: 20 },
      h('div', { alignItems: 'center', height: 40 },
        h('div', { width: 46 + 16 + 44 + 16 + 300 + 16 }),
        h('div', { width: ZONE, justifyContent: 'space-between' },
          text('behind', { color: C.miss, fontSize: 22, fontWeight: 700 }),
          text('ahead', { color: C.green, fontSize: 22, fontWeight: 700 })),
        h('div', { marginLeft: 'auto', gap: 16 }, text('units', { color: C.low, fontSize: 22, width: 84, justifyContent: 'flex-end' }), text('wins', { color: C.low, fontSize: 22, width: 80, justifyContent: 'flex-end' }))),
      top.map((t, i) => edgeRow(t, i + 1, label, max)),
      h('div', { alignItems: 'center', justifyContent: 'center', height: 46 },
        text(`${between} clubs in between`, { color: C.dim, fontSize: 22, letterSpacing: 1 })),
      bottom.map((t, i) => edgeRow(t, s.ranked - i, label, max))),
    footer(`All ${s.ranked} clubs, every division, on maxedge.live/leagues`));
  return render(tree);
}

// ── in-play flag ────────────────────────────────────────────────────────────
//
// Redrawn 23 Oct 2026 (owner) in maxedge.live's own look, the same kit as the
// videos: green header bar with the black MAXEDGE wordmark, flat surface
// cards, pill chips, and club badges as patterned discs in kit colours.
// Square on purpose: 1080x1080 shows uncropped in a Discord channel, an X
// timeline and an Instagram feed, so one PNG serves every channel.
const SQ = 1080;

/** Three-letter mark. Kept for callers and tests; the card itself draws a badge disc. */
function teamMark(name) {
  const words = String(name ?? '').replace(/[^A-Za-zÀ-ž0-9 ]/g, ' ').split(/\s+/)
    .filter(w => w && !/^(FC|AFC|CF|SC|AC|FK|SK|CD|SV|VfB|VfL|1\.)$/i.test(w));
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.slice(0, 3).map(w => w[0]).join('').toUpperCase();
}

// The site wordmark (same paths as social/video-kit/site_kit.py WORDMARK).
const WORDMARK_PATHS = '<g transform="translate(-7.65625,0)"><g>'
  + '<path d="M7.65625 60V0H18.828125L55.1171875 48.9453125L90.859375 0H102.03125V60H94.53125V6.796875L58.7109375 56.0546875H51.9140625L15.15625 6.796875V60Z"/>'
  + '<path transform="translate(103.53125,0)" d="M2.5 60 37.5 0H47.5L82.5 60H73.75L66.25 46.25H18.75L11.25 60ZM22.5 40H62.5L42.5 5Z"/>'
  + '<path transform="translate(187.53125,0)" d="M2.5 60 36.6015625 28.359375 5 0H15.625L41.796875 23.515625L67.1484375 0H77.7734375L47.2265625 28.359375L82.5 60H71.875L41.9921875 33.203125L13.125 60Z"/></g>'
  + '<g fill-rule="evenodd" transform="translate(264.18376,0)"><path d="M7.000 0H56V13H13V23.5H50V36.5H13V47H56V60H11.838L0 49.381V6.499Z"/>'
  + '<path transform="translate(64,0)" d="M0 0H44Q64 0 64 20V40Q64 60 44 60H0Z M13 13V47H42Q51 47 51 38V22Q51 13 42 13Z"/>'
  + '<path transform="translate(136,0)" d="M20 0H64V13H22Q13 13 13 22V38Q13 47 22 47H51V36H36V24H64V60H20Q0 60 0 40V20Q0 0 20 0Z"/>'
  + '<path transform="translate(208,0)" d="M0 0H49.000L56 6.499V13H13V23.5H50V36.5H13V47H56V49.381L44.162 60H0Z"/></g></g>';
const svgUri = s => `data:image/svg+xml;base64,${Buffer.from(s).toString('base64')}`;
const wordmark = (height, fill = '#0A0D11') => ({ type: 'img', props: {
  src: svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520.53 60" fill="${fill}">${WORDMARK_PATHS}</svg>`),
  width: Math.round(height * 520.53 / 60), height } });

// Club badges: patterned discs in kit colours, never the crest, never initials
// (owner rule, 22 Oct 2026). Same table as social/video-kit/site_kit.py KITS.
const KITS = {
  'Arsenal': ['sleeves', '#DB0007', '#FFFFFF'], 'Chelsea': ['solid', '#034694', '#FFFFFF'], 'Tottenham': ['solid', '#FFFFFF', '#132257'],
  'Manchester City': ['solid', '#6CABDD', '#FFFFFF'], 'Manchester United': ['solid', '#DA291C', '#111111'], 'Liverpool': ['solid', '#C8102E', '#FFFFFF'],
  'Brighton': ['stripes', '#0057B8', '#FFFFFF'], 'Newcastle': ['stripes', '#111111', '#FFFFFF'], 'Aston Villa': ['sleeves', '#670E36', '#95BFE5'],
  'Brentford': ['stripes', '#E30613', '#FFFFFF'], 'Everton': ['solid', '#003399', '#FFFFFF'], 'Crystal Palace': ['stripes', '#C4122E', '#1B458F'],
  'Bournemouth': ['stripes', '#DA291C', '#111111'], 'Fulham': ['solid', '#FFFFFF', '#111111'], 'Nottingham Forest': ['solid', '#DD0000', '#FFFFFF'],
  'Leeds': ['solid', '#FFFFFF', '#1D428A'], 'Sunderland': ['stripes', '#EB172B', '#FFFFFF'], 'Coventry': ['solid', '#77B5E6', '#FFFFFF'],
  'Hull City': ['stripes', '#F5A12D', '#111111'], 'Ipswich': ['solid', '#0E63AD', '#FFFFFF'], 'West Ham': ['sleeves', '#7A263A', '#1BB1E7'],
  'Wolves': ['solid', '#FDB913', '#231F20'], 'Barcelona': ['stripes', '#A50044', '#004D98'], 'Real Madrid': ['solid', '#FFFFFF', '#FEBE10'],
  'Atletico Madrid': ['stripes', '#CB3524', '#FFFFFF'], 'Bayern München': ['solid', '#DC052D', '#FFFFFF'], 'Borussia Dortmund': ['solid', '#FDE100', '#111111'],
  'Bayer Leverkusen': ['solid', '#E32221', '#111111'], 'Inter': ['stripes', '#0068A8', '#111111'], 'AC Milan': ['wide', '#FB090B', '#111111'],
  'Juventus': ['stripes', '#111111', '#FFFFFF'], 'Napoli': ['solid', '#12A0D7', '#FFFFFF'], 'AS Roma': ['solid', '#8E1F2F', '#F0BC42'],
  'Lazio': ['solid', '#87D8F7', '#FFFFFF'], 'Paris Saint Germain': ['centre', '#004170', '#DA291C'], 'Celtic': ['hoops', '#018749', '#FFFFFF'],
  'Rangers': ['solid', '#1B458F', '#FFFFFF'], 'Heart Of Midlothian': ['solid', '#8C1D40', '#FFFFFF'], 'Aberdeen': ['solid', '#C8102E', '#FFFFFF'],
  'SC Freiburg': ['solid', '#E2001A', '#111111'], 'FC Augsburg': ['halves', '#BA3733', '#46714D'], 'Borussia Mönchengladbach': ['solid', '#FFFFFF', '#111111'],
  'RB Leipzig': ['solid', '#FFFFFF', '#DD0741'], 'Eintracht Frankfurt': ['solid', '#111111', '#E1000F'], 'VfB Stuttgart': ['solid', '#FFFFFF', '#E32219'],
  'Benfica': ['solid', '#E83030', '#FFFFFF'], 'FC Porto': ['stripes', '#00428C', '#FFFFFF'], 'Sporting CP': ['hoops', '#008057', '#FFFFFF'],
  'Ajax': ['centre', '#FFFFFF', '#D2122E'], 'Feyenoord': ['halves', '#E3000B', '#FFFFFF'], 'PSV Eindhoven': ['stripes', '#ED1C24', '#FFFFFF'],
  'Marseille': ['solid', '#FFFFFF', '#2FAEE0'], 'Lyon': ['solid', '#FFFFFF', '#DA0812'], 'Monaco': ['halves', '#E7001E', '#FFFFFF'],
  'Galatasaray': ['halves', '#A90432', '#FDB912'], 'Fenerbahçe': ['stripes', '#163962', '#FFED00'], 'Beşiktaş': ['stripes', '#111111', '#FFFFFF'],
  'Real Betis': ['stripes', '#00954C', '#FFFFFF'], 'Sevilla': ['solid', '#FFFFFF', '#D81E05'], 'Villarreal': ['solid', '#FFE667', '#005187'],
  'Athletic Club': ['stripes', '#EE2523', '#FFFFFF'], '1899 Hoffenheim': ['solid', '#1961B5', '#FFFFFF'], 'Werder Bremen': ['solid', '#1D9053', '#FFFFFF'],
  'FSV Mainz 05': ['solid', '#C3141E', '#FFFFFF'], 'Union Berlin': ['solid', '#EB1923', '#FFFFFF'], 'VfL Wolfsburg': ['solid', '#65B32E', '#FFFFFF'],
  '1. FC Köln': ['solid', '#FFFFFF', '#ED1C24'], 'Hamburger SV': ['solid', '#FFFFFF', '#0A3F86'], 'FC Schalke 04': ['solid', '#004D9D', '#FFFFFF'],
  'Lens': ['halves', '#FFE100', '#E1001A'], 'Lille': ['solid', '#E01E13', '#20325F'], 'Nice': ['stripes', '#C8102E', '#111111'],
  'Rennes': ['solid', '#E13327', '#111111'], 'Strasbourg': ['solid', '#009FE3', '#FFFFFF'], 'Trabzonspor': ['stripes', '#7A1E30', '#4AB7E8'],
  'Real Sociedad': ['stripes', '#0067B1', '#FFFFFF'], 'Valencia': ['solid', '#FFFFFF', '#111111'],
  'Torreense': ['solid', '#7A1F3D', '#1B2A4A'],
};
const KIT_ALIAS = {
  'bayern munich': 'Bayern München', 'bayern': 'Bayern München', 'man united': 'Manchester United', 'man utd': 'Manchester United',
  'man city': 'Manchester City', 'psg': 'Paris Saint Germain', 'paris': 'Paris Saint Germain', 'spurs': 'Tottenham',
  'tottenham hotspur': 'Tottenham', 'atletico': 'Atletico Madrid', 'atletico de madrid': 'Atletico Madrid', 'dortmund': 'Borussia Dortmund',
  'inter milan': 'Inter', 'milan': 'AC Milan', 'roma': 'AS Roma', 'besiktas': 'Beşiktaş', 'fenerbahce': 'Fenerbahçe',
  'leverkusen': 'Bayer Leverkusen', 'gladbach': 'Borussia Mönchengladbach', 'leipzig': 'RB Leipzig', 'freiburg': 'SC Freiburg',
  'augsburg': 'FC Augsburg', 'hearts': 'Heart Of Midlothian', 'porto': 'FC Porto', 'sporting': 'Sporting CP', 'psv': 'PSV Eindhoven',
  'stuttgart': 'VfB Stuttgart', 'frankfurt': 'Eintracht Frankfurt', 'forest': 'Nottingham Forest', 'wolverhampton': 'Wolves',
  'newcastle united': 'Newcastle', 'brighton & hove albion': 'Brighton', 'west ham united': 'West Ham', 'leeds united': 'Leeds',
  'betis': 'Real Betis', 'athletic bilbao': 'Athletic Club', 'hull': 'Hull City',
};
const plainName = s => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** [pattern, shirt, second] for a club. col is an optional lineups.team_colors row. */
function kitFor(name, col = null) {
  if (KITS[name]) return KITS[name];
  const low = plainName(name).toLowerCase();
  if (KIT_ALIAS[low]) return KITS[KIT_ALIAS[low]];
  const key = low.replace('fc ', '').trim();
  for (const [k, v] of Object.entries(KITS)) {
    const kk = plainName(k).toLowerCase();
    if (kk === key || kk.startsWith(key + ' ') || key.startsWith(kk + ' ') || kk.replace('fc ', '') === key) return v;
  }
  if (col && col.primary) {
    const a = `#${String(col.primary).replace('#', '')}`;
    let b = `#${String(col.number || col.border || 'FFFFFF').replace('#', '')}`;
    if (b.toUpperCase() === a.toUpperCase()) b = a.toUpperCase() !== '#FFFFFF' ? '#FFFFFF' : '#111111';
    return ['solid', a, b];
  }
  return ['solid', '#303439', '#85888E'];
}

function kitPattern(kind, b) {
  const r = (x, y, w, hh) => `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="${b}"/>`;
  if (kind === 'wide') return [0, 50].map(x => r(x, 0, 25, 100)).join('');
  if (kind === 'stripes') return [14, 38, 62, 86].map(x => r(x, 0, 12, 100)).join('');
  if (kind === 'hoops') return [14, 38, 62, 86].map(y => r(0, y, 100, 12)).join('');
  if (kind === 'halves') return r(50, 0, 50, 100);
  if (kind === 'centre') return r(36, 0, 28, 100);
  if (kind === 'sleeves') return r(0, 0, 22, 100) + r(78, 0, 22, 100);
  return '';
}

/** Patterned club-colour disc with a lower band in the second colour (shirt over shorts). */
function badgeImg(name, size, col) {
  const [kind, a, b] = kitFor(name, col);
  const ring = ['#FFFFFF', '#111111'].includes(a.toUpperCase()) ? '#30343A' : 'rgba(255,255,255,.18)';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
    + '<defs><clipPath id="c"><circle cx="50" cy="50" r="48"/></clipPath></defs>'
    + `<g clip-path="url(#c)"><rect width="100" height="100" fill="${a}"/>${kitPattern(kind, b)}`
    + `<rect x="0" y="70" width="100" height="30" fill="${b}"/><rect x="0" y="68" width="100" height="3" fill="#0A0D11" opacity=".25"/></g>`
    + `<circle cx="50" cy="50" r="48" fill="none" stroke="${ring}" stroke-width="4"/></svg>`;
  return { type: 'img', props: { src: svgUri(svg), width: size, height: size, style: { flexShrink: 0 } } };
}

function flagClock(m) {
  if (m.period === 'HT') return 'HT';
  return m.minute != null ? `${m.minute}'` : 'LIVE';
}

// Tone colours, from the site tokens: --danger for alerts, --warning otherwise.
const TONE = {
  alert: { ink: '#FF646B', fill: 'rgba(255,100,107,0.10)', line: 'rgba(255,100,107,0.42)' },
  watch: { ink: '#FFF478', fill: 'rgba(255,244,120,0.09)', line: 'rgba(255,244,120,0.40)' },
};

const pill = (label, style = {}) => text(label, {
  borderRadius: 999, padding: '10px 22px', fontSize: 24, fontWeight: 600, whiteSpace: 'nowrap', ...style,
});

function scoreRow(name, goals, reds, note, tone, col, first) {
  return h('div', { alignItems: 'center', gap: 24, paddingTop: first ? 0 : 18, marginTop: first ? 0 : 18,
    borderTop: first ? 'none' : `2px solid ${C.border}` },
    badgeImg(name, 76, col),
    h('div', { flexDirection: 'column', flexGrow: 1, minWidth: 0 },
      h('div', { alignItems: 'center', gap: 14 },
        text(name, { color: C.ink, fontSize: name.length > 18 ? 40 : 46, fontWeight: 700, letterSpacing: -1, maxWidth: 640 }),
        reds > 0 ? h('div', { gap: 6 }, Array.from({ length: Math.min(reds, 3) },
          () => h('div', { width: 20, height: 28, borderRadius: 4, backgroundColor: C.red }))) : null),
      note ? text(note, { color: tone.ink, fontSize: 21, fontWeight: 600, letterSpacing: 2, marginTop: 6 }) : null),
    h('div', { width: 92, height: 92, borderRadius: 22, backgroundColor: C.tile, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
      text(goals ?? 0, { color: C.ink, fontSize: 58, fontWeight: 700 })));
}

function statRow(label, home, away, fmt, first) {
  const a = Number(home) || 0, b = Number(away) || 0;
  const none = a + b <= 0;                       // 0-0 is an empty bar, not an even split
  const share = none ? 0 : a / (a + b);
  return h('div', { flexDirection: 'column', marginTop: first ? 0 : 16 },
    h('div', { justifyContent: 'space-between', alignItems: 'center' },
      text(fmt(home), { color: C.ink, fontSize: 28, fontWeight: 700, width: 140 }),
      text(label, { color: C.low, fontSize: 20, fontWeight: 600, letterSpacing: 3 }),
      text(fmt(away), { color: C.ink, fontSize: 28, fontWeight: 700, width: 140, justifyContent: 'flex-end' })),
    h('div', { height: 10, marginTop: 8, gap: share > 0 && share < 1 ? 6 : 0 },
      h('div', { width: `${(share * 100).toFixed(1)}%`, borderRadius: 5, backgroundColor: C.green }),
      h('div', { flexGrow: 1, borderRadius: 5, backgroundColor: '#3A3F46' })));
}

/**
 * One in-play flag as a square card. match is an /api/inplay tracker row,
 * flag one of its flags. Facts only: score, clock, the flag's own sentence and
 * the live stats. No price, no probability, no selection.
 * opts.colors: optional { home, away } lineups.team_colors rows, used for
 * clubs not in KITS.
 */
async function flagCard(match, flag, opts = {}) {
  const st = match.stats ?? null;
  const hs = st?.home ?? {}, as = st?.away ?? {};
  const tone = flag.tone === 'alert' ? TONE.alert : TONE.watch;
  const title = String(flag.title ?? '').toUpperCase();
  const stats = [];
  if (st && hs.xg != null && as.xg != null) stats.push(['XG', hs.xg, as.xg, v => Number(v).toFixed(2)]);
  if (st && hs.shotsOn != null && as.shotsOn != null) stats.push(['ON TARGET', hs.shotsOn, as.shotsOn, v => String(v)]);
  if (st && hs.possession != null && as.possession != null) stats.push(['POSSESSION', hs.possession, as.possession, v => `${v}%`]);
  const shown = stats.slice(0, 3);
  // A red-card flag always shows at least one card on its side, even when the
  // tracker row has no stats block to count them from.
  const redsFor = (side, n) => Math.max(Number(n) || 0, flag.kind === 'red-card' && flag.side === side ? 1 : 0);
  // Without the stats card the body is short, so it sits in the middle.
  const spacer = () => h('div', { flexGrow: 1 });

  const tree = h('div', { flexDirection: 'column', width: SQ, height: SQ, backgroundColor: C.page, fontFamily: 'Onest, OnestExt' },
    // Header bar: the site's green band with the black wordmark.
    h('div', { height: 112, backgroundColor: C.green, alignItems: 'center', justifyContent: 'space-between', padding: '0 56px', flexShrink: 0 },
      wordmark(40),
      pill('IN-PLAY FLAG', { backgroundColor: '#0A0D11', color: C.green, fontSize: 22, fontWeight: 700, letterSpacing: 2 })),
    h('div', { flexDirection: 'column', flexGrow: 1, padding: '32px 56px 0' },
      shown.length ? null : spacer(),
      // Chips: live clock, competition.
      h('div', { gap: 12, alignItems: 'center' },
        h('div', { alignItems: 'center', gap: 10, borderRadius: 999, padding: '10px 22px', backgroundColor: 'rgba(255,100,107,0.12)' },
          h('div', { width: 12, height: 12, borderRadius: 6, backgroundColor: C.red }),
          text(`LIVE  ${flagClock(match)}`, { color: '#FF646B', fontSize: 24, fontWeight: 700, letterSpacing: 1 })),
        match.league ? pill(match.league, { border: '2px solid #303439', color: C.mid, maxWidth: 640 }) : null),
      // Scoreboard.
      h('div', { flexDirection: 'column', marginTop: 20, backgroundColor: C.card, borderRadius: 36, padding: '24px 34px', flexShrink: 0 },
        scoreRow(match.homeTeam, match.homeGoals, redsFor('home', hs.reds), flag.side === 'home' ? title : null, tone, opts.colors?.home, true),
        scoreRow(match.awayTeam, match.awayGoals, redsFor('away', as.reds), flag.side === 'away' ? title : null, tone, opts.colors?.away, false)),
      // The flag itself.
      h('div', { marginTop: 16, borderRadius: 36, padding: '24px 34px 24px 26px', gap: 22, flexShrink: 0,
        backgroundColor: tone.fill, border: `2px solid ${tone.line}` },
        h('div', { width: 6, borderRadius: 3, backgroundColor: tone.ink, flexShrink: 0 }),
        text(flag.detail ?? '', { color: C.ink, fontSize: 31, fontWeight: 500, lineHeight: 1.3, flexGrow: 1, minWidth: 0 })),
      // Live stats, when the tracker has them.
      shown.length ? h('div', { flexDirection: 'column', marginTop: 16, backgroundColor: C.card, borderRadius: 36, padding: '22px 34px', flexShrink: 0 },
        shown.map(([l, a, b, f], i) => statRow(l, a, b, f, i === 0))) : null,
      spacer(),
      h('div', { justifyContent: 'space-between', alignItems: 'center', padding: '18px 0 26px', borderTop: `2px solid ${C.border}`, marginTop: 14, flexShrink: 0 },
        text('18+  ·  Live match facts, not advice', { color: C.dim, fontSize: 21 }),
        text('maxedge.live', { color: C.ink, fontSize: 24, fontWeight: 600 }))));
  return render(tree, SQ, SQ);
}

module.exports = { trendsCard, playersCard, moversCard, edgeCard, flagCard, teamMark, kitFor, ukTime };

// The drawing kit, for lib/discordMotion (the animated X versions of these
// cards). Same pieces, so a video and its still cannot drift apart.
module.exports._kit = {
  C, W, H, PAD, INNER, T, h, text, svgImg, cutCard, chip, metal, wordmark, badgeImg, fonts,
  ukTime, ukDay, pct, tintFor, koChip, tag, kicker, sideBadge, notch, slope, shareOf, sgn, FOOT,
};
