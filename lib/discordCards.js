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
const W = 1200;
const PAD = 56;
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

/** The green masthead with the black wordmark, then the metallic title. */
function masthead(kicker, title, sub, aside = null) {
  return [
    h('div', { height: 100, backgroundColor: C.bar, alignItems: 'center', justifyContent: 'space-between', padding: `0 ${PAD}px`, flexShrink: 0 },
      wordmark(34, C.barInk),
      chip(kicker, { bg: C.barInk, ink: C.bar, ground: C.bar, size: 20, pad: '11px 20px', spacing: 3 })),
    h('div', { justifyContent: 'space-between', alignItems: 'flex-end', padding: `40px ${PAD}px 30px`, flexShrink: 0 },
      h('div', { flexDirection: 'column' },
        metal(title, 64),
        text(sub, { color: C.low, fontSize: 21, marginTop: 14 })),
      aside),
  ];
}

function footer() {
  return h('div', { justifyContent: 'space-between', alignItems: 'center', margin: `auto ${PAD}px 0`, padding: '22px 0 28px',
    borderTop: `1px solid ${C.border}`, flexShrink: 0 },
    text(FOOT, { color: C.dim, fontSize: 18 }),
    text('maxedge.live', { color: C.ink, fontSize: 21, fontWeight: 700 }));
}

const page = (width, height, ...children) => h('div', {
  flexDirection: 'column', width, height, backgroundColor: C.page, fontFamily: 'Onest, OnestExt',
}, ...children);

async function render(tree, height, width = W) {
  const { default: satori } = await import('satori');
  const { Resvg } = require('@resvg/resvg-js');
  const svg = await satori(tree, { width, height, fonts: fonts() });
  return new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
}

// ── shared marks ────────────────────────────────────────────────────────────

const pct = x => `${Math.round(x * 100)}%`;
const TW = 1800;
const GAP = 20;

/** Each market wears its own colour, so a tile is read by colour before text. */
const MARKET_TINT = {
  over25: C.green, btts: '#D3F250', under25: '#FFB547',
};
const tintFor = (key, i = 0) => MARKET_TINT[key] ?? [C.green, '#D3F250', '#FFB547', '#5CF0B0', '#FF8A4C', '#9FD8FF'][i % 6];

/**
 * A run as an equaliser: a full bar where it happened, a stub where it did
 * not, oldest to newest. The shape of the run reads before any number.
 */
function equaliser(hits, { color, w = 12, gap = 5, ht = 46 } = {}) {
  const stub = Math.max(5, Math.round(ht * 0.22));
  const width = hits.length * w + Math.max(0, hits.length - 1) * gap;
  const bars = hits.map((hit, i) => {
    const x = i * (w + gap);
    const bh = hit ? ht : stub;
    return `<rect x="${x}" y="${ht - bh}" width="${w}" height="${bh}" fill="${hit ? 'url(#q)' : C.track}"/>`;
  }).join('');
  return svgImg(Math.max(width, 1), ht,
    `<defs><linearGradient id="q" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity="0.55"/></linearGradient></defs>${bars}`);
}

/** The kickoff as a small cut chip. */
const koChip = (iso, ground = C.tile) => chip(ukTime(iso), { bg: C.chip, ink: C.ink, ground, size: 18, weight: 600, pad: '7px 11px', spacing: 0.5 });

/** A filled market tag in the market's own colour. */
const marketTag = (label, color, ground, size = 17) => chip(String(label).toUpperCase(), { bg: color, ink: C.barInk, ground, size, pad: '8px 13px', spacing: 1.5 });

/** A neutral disc for the draw, which has no kit. */
const drawDisc = size => svgImg(size, size,
  `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 2}" fill="${C.chip}" stroke="${C.lit}" stroke-width="2"/>`
  + `<path d="M${size * 0.32} ${size * 0.42}H${size * 0.68}M${size * 0.32} ${size * 0.58}H${size * 0.68}" stroke="${C.mid}" stroke-width="${Math.max(2, size / 14)}" stroke-linecap="round"/>`);

/** A thin slanted rule in a colour: the cut-E edge used as a graphic accent. */
const slash = (color, ht = 40) => svgImg(14, ht, `<path d="M10 0H14L4 ${ht}H0Z" fill="${color}"/>`);

function legendRow(items) {
  return h('div', { alignItems: 'center', gap: 14 },
    ...items.map(([mark, label]) => h('div', { alignItems: 'center', gap: 8 }, mark, text(label, { color: C.mid, fontSize: 17 }))));
}

// ── hit rates: today's trends ───────────────────────────────────────────────
//
// One hero (the strongest shared trend of the day) and a grid of every other
// fixture beneath it. Each tile carries its market's colour, and each club's
// last ten games are an equaliser, so the strength of a trend is visible from
// the shape alone.

function shareOf(f, field) {
  const hits = (f.h?.[field] ?? 0) + (f.a?.[field] ?? 0);
  const games = (f.h?.n ?? 0) + (f.a?.n ?? 0);
  return { hits, games, share: games ? hits / games : 0 };
}

function heroTeam(name, form, field, color) {
  return h('div', { flexDirection: 'column', gap: 10 },
    h('div', { alignItems: 'center', gap: 12 },
      badgeImg(name, 40),
      text(name, { color: C.ink, fontSize: 22, fontWeight: 700, maxWidth: 300 }),
      text(`${form[field]}/${form.n}`, { color, fontSize: 22, fontWeight: 800 })),
    equaliser(form.seq[field], { color, w: 36, gap: 10, ht: 84 }));
}

function trendHero(f, section) {
  const color = section.color;
  const { hits, games, share } = shareOf(f, section.field);
  const home = f.home_team?.name ?? 'Home', away = f.away_team?.name ?? 'Away';
  return cutCard({ cut: 16, padding: '30px 36px', margin: `0 ${PAD}px`, flexDirection: 'row', alignItems: 'center', gap: 40 },
    h('div', { flexDirection: 'column', width: 560, flexShrink: 0 },
      h('div', { alignItems: 'center', gap: 12 },
        text('STRONGEST TREND', { color: C.low, fontSize: 17, fontWeight: 700, letterSpacing: 3 }),
        marketTag(section.title, color, C.card)),
      metal(`${home} v ${away}`, 46, { style: { marginTop: 20, lineHeight: 1.08, maxWidth: 560 } }),
      h('div', { alignItems: 'center', gap: 12, marginTop: 20 },
        koChip(f.kickoff_at, C.card),
        text('both clubs, last 10 games each', { color: C.low, fontSize: 18 }))),
    h('div', { flexDirection: 'column', gap: 22, flexGrow: 1 },
      heroTeam(home, f.h, section.field, color),
      heroTeam(away, f.a, section.field, color)),
    h('div', { flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 },
      metal(pct(share), 132, { green: true, spacing: -6 }),
      text(`${hits} of their last ${games} games`, { color: C.mid, fontSize: 20, marginTop: 6 })));
}

const TCOL = Math.floor((TW - PAD * 2 - GAP * 2) / 3);

function trendTile(f, section) {
  const color = section.color;
  const { hits, games, share } = shareOf(f, section.field);
  const home = f.home_team?.name ?? 'Home', away = f.away_team?.name ?? 'Away';
  const side = (name, form) => h('div', { alignItems: 'center', gap: 10, marginTop: 12 },
    badgeImg(name, 28),
    text(name, { color: C.mid, fontSize: 16, fontWeight: 500, width: 190 }),
    equaliser(form.seq[section.field], { color, w: 11, gap: 4, ht: 30 }),
    text(`${form[section.field]}/${form.n}`, { color: C.ink, fontSize: 18, fontWeight: 700 }));
  return cutCard({ width: TCOL, padding: '20px 22px' },
    h('div', { alignItems: 'center', justifyContent: 'space-between' },
      marketTag(section.title, color, C.card, 15),
      koChip(f.kickoff_at, C.card)),
    h('div', { alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 14, gap: 12 },
      text(`${home} v ${away}`, { color: C.ink, fontSize: 22, fontWeight: 800, lineHeight: 1.15, maxWidth: 330 }),
      h('div', { flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 },
        text(pct(share), { color, fontSize: 40, fontWeight: 800, letterSpacing: -1.5, lineHeight: 1 }),
        text(`${hits}/${games}`, { color: C.low, fontSize: 15, marginTop: 2 }))),
    side(home, f.h),
    side(away, f.a));
}

function gridRows(tiles, cols = 3) {
  const rows = [];
  for (let i = 0; i < tiles.length; i += cols) rows.push(tiles.slice(i, i + cols));
  return h('div', { flexDirection: 'column', gap: GAP, padding: `0 ${PAD}px` },
    rows.map(r => h('div', { gap: GAP, alignItems: 'stretch' }, r)));
}

const sectionTitle = (label, aside) => h('div', { alignItems: 'center', justifyContent: 'space-between', padding: `30px ${PAD}px 16px` },
  h('div', { alignItems: 'center', gap: 12 }, slash(C.green, 26), text(label, { color: C.ink, fontSize: 24, fontWeight: 800, letterSpacing: -0.3 })),
  aside);

/** sections: [{ title, field, list }] from discordDigest.trendSections */
async function trendsCard(sections, { now = new Date() } = {}) {
  const tinted = sections.map((s, i) => ({ ...s, color: tintFor(s.field, i) }));
  const all = tinted.flatMap(s => s.list.map(f => ({ f, s, ...shareOf(f, s.field) })));
  const best = all.slice().sort((a, b) => b.share - a.share || b.hits - a.hits)[0];
  const rest = all.filter(x => x !== best).sort((a, b) => b.share - a.share);
  const rows = Math.ceil(rest.length / 3);
  const height = 690 + (rest.length ? 70 + rows * 252 + (rows - 1) * GAP : 0);
  const legend = legendRow([
    [equaliser([true], { color: C.green, w: 12, ht: 22 }), 'happened'],
    [equaliser([false], { color: C.green, w: 12, ht: 22 }), 'did not'],
  ]);
  const tree = page(TW, height,
    ...masthead('HIT RATES', "Today's trends",
      `${ukDay(now)}  ·  fixtures where both clubs share a pattern  ·  kick-offs UK time`, legend),
    best ? trendHero(best.f, best.s) : null,
    rest.length ? sectionTitle('Also trending today', text(`${rest.length} more ${rest.length === 1 ? 'fixture' : 'fixtures'}`, { color: C.low, fontSize: 18 })) : null,
    rest.length ? gridRows(rest.map(x => trendTile(x.f, x.s))) : null,
    h('div', { height: 28 }),
    footer());
  return render(tree, height, TW);
}

// ── hit rates: players ──────────────────────────────────────────────────────

function playerHero(p, title, color) {
  const share = p.games ? p.hits / p.games : 0;
  return cutCard({ cut: 16, padding: '30px 36px', margin: `0 ${PAD}px`, flexDirection: 'row', alignItems: 'center', gap: 40 },
    h('div', { flexDirection: 'column', width: 600, flexShrink: 0 },
      h('div', { alignItems: 'center', gap: 12 },
        text('IN-FORM PLAYER', { color: C.low, fontSize: 17, fontWeight: 700, letterSpacing: 3 }),
        marketTag(title, color, C.card)),
      h('div', { alignItems: 'center', gap: 18, marginTop: 18 },
        badgeImg(p.team, 56),
        metal(p.name, 52, { style: { lineHeight: 1.05, maxWidth: 520 } })),
      h('div', { alignItems: 'center', gap: 12, marginTop: 18 },
        koChip(p.kickoff_at, C.card),
        text(`${p.team} v ${p.opponent}`, { color: C.mid, fontSize: 19, maxWidth: 460 }))),
    h('div', { flexDirection: 'column', flexGrow: 1, gap: 10 },
      text('last 10 games played', { color: C.low, fontSize: 17 }),
      equaliser(p.run, { color, w: 30, gap: 9, ht: 120 })),
    h('div', { flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 },
      metal(`${p.hits}/${p.games}`, 120, { green: true, spacing: -5 }),
      text(`${pct(share)} hit rate`, { color: C.mid, fontSize: 20, marginTop: 6 })));
}

function playerTile(p, title, color) {
  const share = p.games ? p.hits / p.games : 0;
  return cutCard({ width: TCOL, padding: '20px 22px' },
    h('div', { alignItems: 'center', justifyContent: 'space-between' },
      marketTag(title, color, C.card, 15),
      koChip(p.kickoff_at, C.card)),
    h('div', { alignItems: 'center', gap: 14, marginTop: 14 },
      badgeImg(p.team, 40),
      h('div', { flexDirection: 'column', flexGrow: 1, minWidth: 0 },
        text(p.name, { color: C.ink, fontSize: 23, fontWeight: 800, maxWidth: 300 }),
        text(`${p.team} v ${p.opponent}`, { color: C.low, fontSize: 16, marginTop: 3, maxWidth: 300 })),
      h('div', { flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 },
        text(`${p.hits}/${p.games}`, { color, fontSize: 34, fontWeight: 800, letterSpacing: -1, lineHeight: 1 }),
        text(pct(share), { color: C.low, fontSize: 15, marginTop: 2 }))),
    h('div', { marginTop: 14 }, equaliser(p.run, { color, w: 38, gap: 9, ht: 34 })));
}

/** sections: [{ title, list }] from discordDigest.playerSections. */
async function playersCard(sections, { now = new Date() } = {}) {
  const all = sections.flatMap((s, i) => s.list.map(p => ({ p, title: s.title, color: tintFor(null, i), share: p.games ? p.hits / p.games : 0 })));
  const best = all.slice().sort((a, b) => b.share - a.share || b.games - a.games)[0];
  const rest = all.filter(x => x !== best).sort((a, b) => b.share - a.share);
  const rows = Math.ceil(rest.length / 3);
  const height = 640 + (rest.length ? 70 + rows * 186 + (rows - 1) * GAP : 0);
  const legend = legendRow([
    [equaliser([true], { color: C.green, w: 12, ht: 22 }), 'happened'],
    [equaliser([false], { color: C.green, w: 12, ht: 22 }), 'did not'],
  ]);
  const tree = page(TW, height,
    ...masthead('HIT RATES', 'Player hit rates',
      `${ukDay(now)}  ·  each player's last 10 games played, oldest to newest  ·  kick-offs UK time`, legend),
    best ? playerHero(best.p, best.title, best.color) : null,
    rest.length ? sectionTitle('More players on a run', text(`${rest.length} more`, { color: C.low, fontSize: 18 })) : null,
    rest.length ? gridRows(rest.map(x => playerTile(x.p, x.title, x.color))) : null,
    h('div', { height: 28 }),
    footer());
  return render(tree, height, TW);
}

// ── market pulse: movers ────────────────────────────────────────────────────
//
// Landscape, two lanes side by side: money coming in on the left, money going
// out on the right. Every move is drawn as its own slope from the opening
// price to now, so the steepest lines are the biggest stories.

const svgIcon = (d, fill, size) => ({
  type: 'svg', props: { width: size, height: size, viewBox: '0 0 24 24',
    children: [{ type: 'path', props: { d, fill } }] },
});
const tri = (up, fill, size = 14) => svgIcon(up ? 'M12 4 L22 20 L2 20 Z' : 'M2 4 L22 4 L12 20 Z', fill, size);
const arrow = (fill, size = 18) => svgIcon('M2 11 H17 L12 6 L13.5 4.5 L21 12 L13.5 19.5 L12 18 L17 13 H2 Z', fill, size);

/** Open to now as a slope, its steepness set by the move against the day's biggest. */
function slope(move, max, color, w = 170, ht = 56) {
  const up = move > 0;
  const k = max ? Math.min(1, Math.abs(move) / max) : 0;
  const span = 8 + k * (ht - 16);
  const y0 = up ? ht - 4 : 4, y1 = up ? ht - 4 - span : 4 + span;
  const a = { x: 6, y: y0 }, b = { x: w - 6, y: y1 };
  return svgImg(w, ht,
    `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0.32"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>`
    + `<path d="M${a.x} ${a.y}L${b.x} ${b.y}L${b.x} ${ht}L${a.x} ${ht}Z" fill="url(#s)"/>`
    + `<path d="M${a.x} ${a.y}L${b.x} ${b.y}" stroke="${color}" stroke-width="3" fill="none" stroke-linecap="round"/>`
    + `<circle cx="${a.x}" cy="${a.y}" r="4" fill="${C.page}" stroke="${C.dim}" stroke-width="2"/>`
    + `<circle cx="${b.x}" cy="${b.y}" r="5.5" fill="${color}"/>`);
}

function moverRow(m, i, color, max) {
  const up = m.move > 0;
  return h('div', { alignItems: 'center', gap: 18, paddingTop: i ? 16 : 4, marginTop: i ? 16 : 0,
    borderTop: i ? `1px solid ${C.soft}` : 'none' },
    m.side === 'Draw' ? drawDisc(46) : badgeImg(m.side, 46),
    h('div', { flexDirection: 'column', width: 250, flexShrink: 0 },
      text(m.side, { color: C.ink, fontSize: 25, fontWeight: 800, width: 250, lineHeight: 1.1 }),
      text(`${m.vs}  ·  ${ukTime(m.kickoff_at)}`, { color: C.low, fontSize: 16, marginTop: 4, width: 250 })),
    slope(m.move, max, color),
    h('div', { flexDirection: 'column', alignItems: 'flex-end', flexGrow: 1 },
      h('div', { alignItems: 'center', gap: 6 },
        tri(up, color, 15),
        text(pct(Math.abs(m.move)), { color, fontSize: 32, fontWeight: 800, letterSpacing: -1, lineHeight: 1 })),
      h('div', { alignItems: 'center', gap: 6, marginTop: 6 },
        text(m.open.toFixed(2), { color: C.dim, fontSize: 18, fontWeight: 600 }),
        arrow(C.dim, 16),
        text(m.now.toFixed(2), { color: C.ink, fontSize: 18, fontWeight: 700 }))));
}

function moverLane(title, sub, list, color, up, max) {
  return cutCard({ flex: 1, padding: '24px 28px 26px' },
    h('div', { alignItems: 'center', gap: 14, marginBottom: 20 },
      marketTag(title, color, C.card),
      text(sub, { color: C.low, fontSize: 18 })),
    list.length ? list.map((m, i) => moverRow(m, i, color, max))
      : text(up ? 'Nothing drifted far enough to list.' : 'Nothing shortened far enough to list.', { color: C.dim, fontSize: 19 }));
}

function moverHero(m, max) {
  const up = m.move > 0;
  const color = up ? C.yellow : C.green;
  return cutCard({ cut: 16, padding: '28px 36px', margin: `0 ${PAD}px ${GAP}px`, flexDirection: 'row', alignItems: 'center', gap: 36 },
    h('div', { flexDirection: 'column', width: 620, flexShrink: 0 },
      h('div', { alignItems: 'center', gap: 12 },
        text('BIGGEST MOVE TODAY', { color: C.low, fontSize: 17, fontWeight: 700, letterSpacing: 3 }),
        marketTag(up ? 'Drifted' : 'Shortened', color, C.card)),
      h('div', { alignItems: 'center', gap: 18, marginTop: 18 },
        m.side === 'Draw' ? drawDisc(60) : badgeImg(m.side, 60),
        metal(m.side, 54, { style: { lineHeight: 1.05, maxWidth: 520 } })),
      text(`${m.vs}  ·  ${ukTime(m.kickoff_at)} UK`, { color: C.mid, fontSize: 20, marginTop: 14 })),
    h('div', { flexGrow: 1, justifyContent: 'center' }, slope(m.move, max, color, 420, 120)),
    h('div', { flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 },
      h('div', { alignItems: 'center', gap: 10 },
        tri(up, color, 34),
        text(pct(Math.abs(m.move)), { color, fontSize: 120, fontWeight: 800, letterSpacing: -5, lineHeight: 1 })),
      h('div', { alignItems: 'center', gap: 14, marginTop: 8 },
        text(m.open.toFixed(2), { color: C.dim, fontSize: 30, fontWeight: 600 }),
        arrow(C.dim, 28),
        text(m.now.toFixed(2), { color: C.ink, fontSize: 36, fontWeight: 800 }))));
}

/** groups: { shortened: [...], drifted: [...] } rows from discordDigest.moverRows */
async function moversCard({ shortened, drifted }, { now = new Date() } = {}) {
  const all = [...shortened, ...drifted];
  const max = Math.max(...all.map(m => Math.abs(m.move)), 0);
  const top = all.slice().sort((a, b) => Math.abs(b.move) - Math.abs(a.move))[0];
  const s = shortened.filter(m => m !== top), d = drifted.filter(m => m !== top);
  const most = Math.max(s.length, d.length, 1);
  const height = 640 + 92 + most * 92;
  const tree = page(TW, height,
    ...masthead('MARKET PULSE', 'Market movers',
      `${ukDay(now)}  ·  match result, typical price across 3+ bookmakers, open to now  ·  a move shows where the market went, not who is right`),
    top ? moverHero(top, max) : null,
    h('div', { gap: GAP, alignItems: 'stretch', padding: `0 ${PAD}px` },
      moverLane('Shortened', 'price came in', s, C.green, false, max),
      moverLane('Drifted', 'price went out', d, C.yellow, true, max)),
    h('div', { height: 28 }),
    footer());
  return render(tree, height, TW);
}

// ── edge table ──────────────────────────────────────────────────────────────
//
// A butterfly chart on one axis: clubs beating their own closing price grow
// right in green, clubs behind it grow left in red, every name sitting on the
// centre line. The headline numbers sit above as stat tiles.

const EDGE_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const dayMonth = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? '')); return m ? `${Number(m[3])} ${EDGE_MONTHS[Number(m[2]) - 1]}` : 'the latest round'; };
const sgn = (x, dp = 1) => `${x >= 0 ? '+' : '-'}${Math.abs(x).toFixed(dp)}`;

const WING = 560;

function wingBar(t, max, side) {
  const pos = side === 'right';
  const color = pos ? C.green : C.miss;
  const len = Math.max(10, Math.round(Math.min(1, Math.abs(t.edgePoints) / (max || 1)) * (WING - 210)));
  const label = h('div', { flexDirection: 'column', alignItems: pos ? 'flex-start' : 'flex-end' },
    text(`${sgn(t.edgePoints)} wins`, { color, fontSize: 24, fontWeight: 800, letterSpacing: -0.5, lineHeight: 1 }),
    text(`${sgn(t.profitUnits, 1)}u  ·  z ${sgn(t.z)}`, { color: Math.abs(t.z) >= 2 ? C.mid : C.dim, fontSize: 15, marginTop: 4 }));
  const bar = svgImg(len, 30,
    `<defs><linearGradient id="b" x1="${pos ? 0 : 1}" y1="0" x2="${pos ? 1 : 0}" y2="0"><stop offset="0" stop-color="${color}" stop-opacity="0.45"/><stop offset="1" stop-color="${color}"/></linearGradient></defs>`
    + `<path d="${pos ? `M0 0H${len - 8}L${len} 8V30H0Z` : `M8 0H${len}V30H0V8Z`}" fill="url(#b)"/>`);
  return h('div', { width: WING, alignItems: 'center', justifyContent: pos ? 'flex-start' : 'flex-end', gap: 14 },
    ...(pos ? [bar, label] : [label, bar]));
}

function edgeLine(t, label, rank, max, side) {
  const empty = h('div', { width: WING });
  return h('div', { alignItems: 'center', height: 66 },
    side === 'left' ? wingBar(t, max, 'left') : empty,
    h('div', { flexGrow: 1, alignItems: 'center', gap: 14, padding: '0 18px', borderLeft: `2px solid ${C.lit}`, borderRight: `2px solid ${C.lit}`, height: 66 },
      text(`${rank}`, { color: C.dim, fontSize: 19, fontWeight: 700, width: 38, justifyContent: 'flex-end', flexShrink: 0 }),
      badgeImg(t.team, 40),
      h('div', { flexDirection: 'column', minWidth: 0 },
        text(t.team, { color: C.ink, fontSize: 22, fontWeight: 800, width: 330, lineHeight: 1.1 }),
        text(`${label(t.div)}  ·  ${t.wins}-${t.draws}-${t.losses}`, { color: C.low, fontSize: 15, marginTop: 3, width: 330 }))),
    side === 'right' ? wingBar(t, max, 'right') : empty);
}

function statTile(value, label, color = C.ink) {
  return cutCard({ flex: 1, padding: '20px 24px', bg: C.card },
    text(value, { color, fontSize: 52, fontWeight: 800, letterSpacing: -2, lineHeight: 1 }),
    text(label, { color: C.low, fontSize: 18, marginTop: 8 }));
}

/** s from lib/edgeTable.edgeSummary; finding is the sentence edgeFinding() wrote. */
async function edgeCard(s, { season, label, finding, now = new Date() }) {
  const rowsN = s.top.length + s.bottom.length;
  const height = 740 + rowsN * 66;
  const max = Math.max(...[...s.top, ...s.bottom].map(t => Math.abs(t.edgePoints)), 0);
  const between = Math.max(0, s.ranked - s.top.length - s.bottom.length);
  const tree = page(TW, height,
    ...masthead('EDGE TABLE', `${season} edge table`,
      `Results through ${dayMonth(s.throughDate)}  ·  each club against its own closing price, margin taken out`),
    h('div', { gap: GAP, padding: `0 ${PAD}px` },
      statTile(String(s.ranked), 'clubs ranked'),
      statTile(String(s.clearNominal ?? 0), 'past two standard errors', C.green),
      statTile(`~${Number(s.expectedByChance ?? 0).toFixed(1)}`, 'expected by chance alone', C.mid),
      statTile(String(s.clearBar ?? 0), 'clear the bar once corrected', s.clearBar ? C.green : C.dim)),
    cutCard({ margin: `${GAP}px ${PAD}px 0`, padding: '22px 0 24px' },
      h('div', { alignItems: 'center', padding: '0 0 14px' },
        h('div', { width: WING, justifyContent: 'flex-end', paddingRight: 24 }, marketTag('Behind the close', C.miss, C.card, 15)),
        h('div', { flexGrow: 1, justifyContent: 'center' }, text('wins above or below the fair price', { color: C.low, fontSize: 16 })),
        h('div', { width: WING, paddingLeft: 24 }, marketTag('Beating the close', C.green, C.card, 15))),
      s.top.map((t, i) => edgeLine(t, label, i + 1, max, 'right')),
      h('div', { alignItems: 'center', justifyContent: 'center', height: 48, gap: 12 },
        text('· · ·', { color: C.dim, fontSize: 22, letterSpacing: 4 }),
        text(`${between} clubs in between`, { color: C.low, fontSize: 17 }),
        text('· · ·', { color: C.dim, fontSize: 22, letterSpacing: 4 })),
      s.bottom.map((t, i) => edgeLine(t, label, s.ranked - i, max, 'left'))),
    cutCard({ margin: `${GAP}px ${PAD}px 24px`, bg: C.tile, lit: false, padding: '18px 24px', flexDirection: 'row', alignItems: 'center', gap: 18 },
      slash(C.green, 30),
      text(finding, { color: C.mid, fontSize: 20, lineHeight: 1.35, flexGrow: 1, minWidth: 0 })),
    footer());
  return render(tree, height, TW);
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
  const share = a + b > 0 ? a / (a + b) : 0.5;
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
