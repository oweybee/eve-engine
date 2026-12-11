'use strict';

/**
 * lib/discordMotion — the hit-rate, market-pulse and edge-table digests as
 * short looping videos for X (owner, 10 Dec 2026: "posted to X daily too …
 * engaging but alluring to the site").
 *
 * X autoplays a video MUTED in the feed and a reader decides in about a
 * second, so each film is built the same way:
 *   1. HOOK (0 to ~2.6s): one number, full screen, counting up as the data
 *      behind it draws in. Readable without sound and without context.
 *   2. PROOF (~2.6 to ~9s): the digest card building itself, so the number is
 *      shown to come from real games rather than asserted.
 *   3. PULL (~9 to 14s): what is NOT on the card, counted, and the page on
 *      maxedge.live that holds it. The site is where the rest lives, so the
 *      ending is a reason to go there rather than a logo.
 *
 * Every frame is a Satori tree drawn from lib/discordCards' own kit, so a
 * video and the still posted beside it cannot disagree. 1080 x 1350 (4:5,
 * which X shows full width on a phone), 30 fps, no sound. Headlines are set
 * in Unbounded, the owner's video headline face (7 Dec 2026); everything else
 * is Onest, the site's.
 *
 * `frameAt(t)` returns the tree for second t, so a renderer can draw any
 * frame on its own: scripts/renderMotion.js pipes them into ffmpeg.
 */

const fs = require('fs');
const path = require('path');
const K = require('./discordCards')._kit;
const { C, W, H, PAD, INNER, h, text, svgImg, cutCard, chip, metal, wordmark, badgeImg, ukTime, pct, tintFor, tag, kicker, sideBadge, sgn, FOOT } = K;

const FPS = 30;
const DURATION = 14;

// ── fonts ───────────────────────────────────────────────────────────────────

let fontsCache = null;
function fonts() {
  if (fontsCache) return fontsCache;
  const dir = path.dirname(require.resolve('@fontsource/unbounded/package.json'));
  const u = w => ({ name: 'Unbounded', weight: w, style: 'normal',
    data: fs.readFileSync(path.join(dir, 'files', `unbounded-latin-${w}-normal.woff`)) });
  fontsCache = [...K.fonts(), u(700), u(800)];
  return fontsCache;
}

// ── time ────────────────────────────────────────────────────────────────────

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const easeOut = x => 1 - Math.pow(1 - clamp(x), 3);
const easeInOut = x => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
/** 0 before a, 1 after b, eased between. */
const seg = (t, a, b, ease = easeOut) => ease(clamp((t - a) / (b - a)));

const HEAD = 'Unbounded';

// ── frame furniture ─────────────────────────────────────────────────────────

/** A faint drifting grid: motion even on a held frame, no glow. */
function grid(t) {
  const step = 72, off = (t * 10) % step;
  let d = '';
  for (let x = -step; x <= W + step; x += step) d += `M${x + off} 0V${H}`;
  for (let y = -step; y <= H + step; y += step) d += `M0 ${y + off}H${W}`;
  return h('div', { position: 'absolute', top: 0, left: 0 },
    svgImg(W, H, `<path d="${d}" stroke="#FFFFFF" stroke-opacity="0.035" stroke-width="1"/>`));
}

/** Full-bleed layer: everything in a scene sits on one of these. */
const layer = (style, ...children) => h('div', { position: 'absolute', top: 0, left: 0, width: W, height: H, flexDirection: 'column', ...style }, ...children);

/** Move + fade a block in from below. */
const rise = (p, dist = 40) => ({ opacity: clamp(p), transform: `translateY(${Math.round((1 - clamp(p)) * dist)}px)` });

function frame(t, ...layers) {
  return h('div', { position: 'relative', width: W, height: H, backgroundColor: C.page, fontFamily: 'Onest, OnestExt', overflow: 'hidden' },
    grid(t), ...layers);
}

function topBar(p, kick) {
  return h('div', { height: 96, backgroundColor: C.bar, alignItems: 'center', justifyContent: 'space-between', padding: `0 ${PAD}px`,
    transform: `translateY(${Math.round((1 - clamp(p)) * -96)}px)`, flexShrink: 0 },
    wordmark(32, C.barInk),
    chip(kick, { bg: C.barInk, ink: C.bar, ground: C.bar, size: 22, pad: '12px 20px', spacing: 3 }));
}

/** The wordmark in white for the hook and end scenes, where there is no bar. */
const markTop = op => h('div', { position: 'absolute', top: 56, left: PAD, opacity: op }, wordmark(30, C.ink));

const footLine = op => h('div', { position: 'absolute', bottom: 40, left: PAD, right: PAD, justifyContent: 'space-between', opacity: op },
  text(FOOT, { color: C.dim, fontSize: 24 }), text('maxedge.live', { color: C.ink, fontSize: 26, fontWeight: 800 }));

/** A number that counts, set in the headline face. */
const counter = (s, size, color, extra = {}) => text(s, { fontFamily: HEAD, fontSize: size, fontWeight: 800, color, letterSpacing: -size * 0.05, lineHeight: 1, ...extra });

/**
 * The end card. Counts what the post did not show and names the page that
 * holds it, so the last thing on screen is a reason to visit.
 */
function endCard(t, t0, { color, lead, big, bigNote, url, caveat }) {
  const p = k => seg(t, t0 + k, t0 + k + 0.5);
  const pulse = 1 + 0.035 * Math.sin((t - t0) * 5) * seg(t, t0 + 1.2, t0 + 1.6);
  return layer({ alignItems: 'center', justifyContent: 'center', padding: `0 ${PAD}px` },
    h('div', { ...rise(p(0)), marginBottom: 34 }, wordmark(54, C.ink)),
    text(lead, { ...rise(p(0.15)), color: C.mid, fontSize: 36, fontWeight: 600, textAlign: 'center', maxWidth: 860, lineHeight: 1.3 }),
    h('div', { ...rise(p(0.35)), flexDirection: 'column', alignItems: 'center', marginTop: 40 },
      counter(big, 150, color),
      text(bigNote, { color: C.ink, fontSize: 38, fontWeight: 700, marginTop: 14, textAlign: 'center', maxWidth: 860 })),
    h('div', { ...rise(p(0.6)), marginTop: 56, transform: `${rise(p(0.6)).transform} scale(${pulse.toFixed(4)})` },
      chip(url, { bg: color, ink: C.barInk, ground: C.page, size: 40, weight: 800, pad: '22px 36px', spacing: 0.5 })),
    caveat ? text(caveat, { ...rise(p(0.8)), color: C.low, fontSize: 26, marginTop: 34, textAlign: 'center', maxWidth: 820, lineHeight: 1.35 }) : null,
    footLine(p(0.9)));
}

/** Blocks revealed one at a time: k of n shown, the newest one growing. */
function blocksReveal(hits, k, { color, w = 38, gap = 7, ht = 44 }) {
  const stub = Math.max(6, Math.round(ht * 0.2));
  const c = Math.max(3, Math.round(w * 0.16));
  const width = hits.length * w + Math.max(0, hits.length - 1) * gap;
  const shape = (x, y, bw, bh) => `M${x + c} ${y}H${x + bw - c}L${x + bw} ${y + c}V${y + bh}H${x}V${y + c}Z`;
  let s = '';
  hits.forEach((hit, i) => {
    const x = i * (w + gap);
    const g = clamp(k - i);
    s += `<rect x="${x}" y="${ht - 3}" width="${w}" height="3" fill="${C.track}"/>`;
    if (g <= 0) return;
    const full = hit ? ht : stub;
    const bh = Math.max(1, full * easeOut(g));
    s += hit ? `<path d="${shape(x, ht - bh, w, bh)}" fill="${color}"/>` : `<rect x="${x}" y="${ht - bh}" width="${w}" height="${bh}" fill="${C.lit}"/>`;
  });
  return svgImg(Math.max(width, 1), ht, s);
}

/** A slope drawn from the left up to fraction p. */
function slopeDraw(move, max, color, w, ht, p, { dots = true, stroke = 5 } = {}) {
  const up = move > 0;
  const k = max ? Math.min(1, Math.abs(move) / max) : 0;
  const pad = 12, span = (ht - pad * 2) * (0.25 + 0.75 * k);
  const y0 = up ? ht - pad : pad, y1 = up ? ht - pad - span : pad + span;
  const x0 = pad, x1 = w - pad;
  const q = clamp(p);
  const xe = x0 + (x1 - x0) * q, ye = y0 + (y1 - y0) * q;
  return svgImg(w, ht,
    `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0.32"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>`
    + (q > 0 ? `<path d="M${x0} ${y0}L${xe} ${ye}L${xe} ${ht}L${x0} ${ht}Z" fill="url(#s)"/>`
      + `<path d="M${x0} ${y0}L${xe} ${ye}" stroke="${color}" stroke-width="${stroke}" fill="none" stroke-linecap="round"/>` : '')
    + (dots ? `<circle cx="${x0}" cy="${y0}" r="9" fill="${C.page}" stroke="${C.mid}" stroke-width="3"/>` : '')
    + (dots && q > 0.02 ? `<circle cx="${xe}" cy="${ye}" r="${11 + 3 * Math.sin(q * Math.PI)}" fill="${color}"/>` : ''));
}

const listCard = (rows, op = 1) => cutCard({ margin: `0 ${PAD}px`, padding: '8px 32px', opacity: op },
  rows.map((r, i) => h('div', { alignItems: 'center', gap: 22, height: 112, borderTop: i ? `1px solid ${C.soft}` : 'none', ...r.style }, ...r.cells)));

const ellipsis = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };

// ── film 1: hit rates ───────────────────────────────────────────────────────

/**
 * sections: discordDigest.trendSections output. The hook is the day's
 * strongest shared trend: "17/20", both clubs' runs filling beneath it.
 */
function trendsFilm(sections, { now = new Date() } = {}) {
  const all = sections.flatMap((s, i) => s.list.map(f => ({ f, s: { ...s, color: tintFor(s.field, i) }, ...K.shareOf(f, s.field) })))
    .sort((a, b) => b.share - a.share || b.hits - a.hits);
  const [top, ...rest] = all;
  if (!top) return null;
  const shown = rest.slice(0, 3);
  const { f, s } = top;
  const home = f.home_team?.name ?? 'Home', away = f.away_team?.name ?? 'Away';
  const runs = [f.h.seq[s.field], f.a.seq[s.field]];
  const totalFixtures = all.length;

  const hook = t => {
    if (t > 3.0) return null;
    const out = seg(t, 2.55, 3.0, easeInOut);
    const shownBlocks = seg(t, 0.15, 1.35, x => x) * 20;
    const n = runs.flat().filter((hit, i) => hit && i < Math.floor(shownBlocks + 0.5)).length;
    return layer({ padding: `0 ${PAD}px`, justifyContent: 'center', opacity: 1 - out, transform: `translateY(${Math.round(-out * 80)}px)` },
      markTop(1),
      text(s.title.toUpperCase() + ' IN', { color: s.color, fontSize: 34, fontWeight: 800, letterSpacing: 5, ...rise(seg(t, 0, 0.3)) }),
      h('div', { alignItems: 'flex-end', marginTop: 18 },
        counter(String(n), 320, C.ink),
        counter(`/${top.games}`, 130, C.dim, { marginBottom: 34, marginLeft: 8 })),
      text('of their last 20 games', { color: C.mid, fontSize: 44, fontWeight: 600, marginTop: 6, ...rise(seg(t, 0.2, 0.6)) }),
      h('div', { flexDirection: 'column', gap: 16, marginTop: 56 },
        runs.map((run, i) => blocksReveal(run, (seg(t, 0.15, 1.35, x => x) * 20) - i * 10, { color: s.color, w: 84, gap: 11, ht: 64 }))),
      h('div', { flexDirection: 'column', marginTop: 60, ...rise(seg(t, 1.45, 2.0), 60) },
        text(`${home} v ${away}`, { fontFamily: HEAD, color: C.ink, fontSize: 58, fontWeight: 800, letterSpacing: -2, lineHeight: 1.08 }),
        text(`Kicks off ${ukTime(f.kickoff_at)} tonight`, { color: s.color, fontSize: 34, fontWeight: 700, marginTop: 14 })));
  };

  const card = t => {
    if (t < 2.55 || t > 9.6) return null;
    const out = seg(t, 9.1, 9.6, easeInOut);
    const fill = k => seg(t, 3.3 + k * 0.7, 4.6 + k * 0.7, x => x) * 10;
    const share = seg(t, 3.2, 5.0);
    const clubRun = (name, form, k) => h('div', { alignItems: 'center', gap: 18, marginTop: 22 },
      badgeImg(name, 48),
      text(name, { color: C.ink, fontSize: 28, fontWeight: 700, width: 236, ...ellipsis }),
      blocksReveal(form.seq[s.field], fill(k), { color: s.color }),
      text(`${Math.round(form[s.field] * clamp(fill(k) / 10))}/${form.n}`, { color: s.color, fontSize: 30, fontWeight: 800, marginLeft: 'auto' }));
    const rowFor = (x, i) => {
      const p = seg(t, 5.6 + i * 0.35, 6.2 + i * 0.35);
      return { style: { opacity: p, transform: `translateX(${Math.round((1 - p) * 120)}px)` }, cells: [
        K.notch(x.s.color),
        h('div', { flexDirection: 'column', width: 640 },
          text(`${x.f.home_team?.name ?? 'Home'} v ${x.f.away_team?.name ?? 'Away'}`, { color: C.ink, fontSize: 34, fontWeight: 800, letterSpacing: -0.5, width: 640, ...ellipsis }),
          h('div', { gap: 12, marginTop: 6 }, text(x.s.title, { color: x.s.color, fontSize: 25, fontWeight: 700 }), text(`·  ${ukTime(x.f.kickoff_at)}`, { color: C.low, fontSize: 25 }))),
        h('div', { flexDirection: 'column', alignItems: 'flex-end', marginLeft: 'auto' },
          text(pct(x.share * p), { color: x.s.color, fontSize: 50, fontWeight: 800, letterSpacing: -2, lineHeight: 1 }),
          text(`${x.hits}/${x.games}`, { color: C.low, fontSize: 24, marginTop: 4 })),
      ] };
    };
    return layer({ opacity: 1 - out, transform: `translateY(${Math.round(-out * 120)}px)` },
      topBar(seg(t, 2.6, 3.0), 'HIT RATES · TONIGHT'),
      h('div', { flexDirection: 'column', padding: `38px ${PAD}px 28px`, ...rise(seg(t, 2.8, 3.3)) },
        metal("Today's trends", 78, { spacing: -2.5 }),
        text('Games where both clubs share a pattern over their last 10.', { color: C.low, fontSize: 25, marginTop: 14 })),
      cutCard({ cut: 16, margin: `0 ${PAD}px`, padding: '30px 34px 32px', ...rise(seg(t, 2.95, 3.45), 60) },
        h('div', { alignItems: 'center', justifyContent: 'space-between' },
          h('div', { alignItems: 'center', gap: 14 }, tag(s.title, s.color, C.card), K.koChip(f.kickoff_at, C.card)),
          kicker('TOP TREND', s.color)),
        h('div', { alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 24 },
          h('div', { flexDirection: 'column', maxWidth: 520 },
            text(home, { color: C.ink, fontSize: 52, fontWeight: 800, letterSpacing: -1.5, lineHeight: 1.05 }),
            text(`v ${away}`, { color: C.mid, fontSize: 40, fontWeight: 700, lineHeight: 1.1, marginTop: 4 })),
          h('div', { flexDirection: 'column', alignItems: 'flex-end' },
            text(pct(top.share * share), { color: s.color, fontSize: 136, fontWeight: 800, letterSpacing: -7, lineHeight: 0.9 }),
            text(`${top.hits} of their last ${top.games}`, { color: C.mid, fontSize: 25, marginTop: 8 }))),
        h('div', { height: 1, backgroundColor: C.border, marginTop: 26 }),
        clubRun(home, f.h, 0), clubRun(away, f.a, 1)),
      shown.length ? h('div', { padding: `30px ${PAD}px 16px`, opacity: seg(t, 5.3, 5.7) }, kicker('ALSO TRENDING')) : null,
      shown.length ? listCard(shown.map(rowFor)) : null);
  };

  const more = Math.max(0, totalFixtures);
  const end = t => (t < 9.3 ? null : endCard(t, 9.3, {
    color: s.color,
    lead: 'See every one tonight',
    big: String(more), bigNote: more === 1 ? 'game where both clubs share a pattern' : 'games where both clubs share a pattern',
    url: 'maxedge.live/hit-rate',
    caveat: 'Form shows what happened, not what will.',
  }));

  return { duration: DURATION, frameAt: t => frame(t, hook(t), card(t), end(t)) };
}

// ── film 2: market pulse ────────────────────────────────────────────────────

/** groups: discordDigest.moverRows output. The hook is the biggest move. */
function moversFilm({ shortened, drifted }, { now = new Date() } = {}) {
  const all = [...shortened, ...drifted].sort((a, b) => Math.abs(b.move) - Math.abs(a.move));
  const [top, ...rest] = all;
  if (!top) return null;
  const max = Math.abs(top.move);
  const shown = rest.slice(0, 3);
  const colorOf = m => (m.move > 0 ? C.yellow : C.green);
  const color = colorOf(top);
  const up = top.move > 0;
  const tri = (u, fill, size) => ({ type: 'svg', props: { width: size, height: size, viewBox: '0 0 24 24',
    children: [{ type: 'path', props: { d: u ? 'M12 4 L22 20 L2 20 Z' : 'M2 4 L22 4 L12 20 Z', fill } }] } });

  const hook = t => {
    if (t > 3.0) return null;
    const out = seg(t, 2.55, 3.0, easeInOut);
    const q = seg(t, 0.2, 1.5, easeInOut);
    const price = top.open + (top.now - top.open) * q;
    return layer({ padding: `0 ${PAD}px`, justifyContent: 'center', opacity: 1 - out, transform: `translateY(${Math.round(-out * 80)}px)` },
      markTop(1),
      text(`${up ? 'DRIFTED' : 'SHORTENED'} TODAY`, { color, fontSize: 34, fontWeight: 800, letterSpacing: 5, ...rise(seg(t, 0, 0.3)) }),
      h('div', { alignItems: 'center', gap: 26, marginTop: 20 },
        counter(top.open.toFixed(2), 120, C.dim),
        svgImg(84, 60, `<path d="M4 26H62L44 8L52 0L82 30L52 60L44 52L62 34H4Z" fill="${C.dim}"/>`)),
      counter(price.toFixed(2), 300, C.ink, { marginTop: 4 }),
      h('div', { marginTop: 40 }, slopeDraw(top.move, max, color, INNER, 230, q)),
      h('div', { alignItems: 'center', gap: 14, marginTop: 34, ...rise(seg(t, 1.5, 1.9), 30) },
        tri(up, color, 46),
        counter(`${pct(Math.abs(top.move))}`, 92, color),
        text(`${top.side} ${top.vs}`, { color: C.ink, fontSize: 40, fontWeight: 800, marginLeft: 18, maxWidth: 560 })));
  };

  const card = t => {
    if (t < 2.55 || t > 9.6) return null;
    const out = seg(t, 9.1, 9.6, easeInOut);
    const q = seg(t, 3.3, 4.6, easeInOut);
    const row = (m, i) => {
      const p = seg(t, 5.2 + i * 0.35, 5.8 + i * 0.35);
      const c = colorOf(m);
      return { style: { opacity: p, transform: `translateX(${Math.round((1 - p) * 120)}px)` }, cells: [
        sideBadge(m.side, 52),
        h('div', { flexDirection: 'column', width: 390 },
          text(m.side, { color: C.ink, fontSize: 34, fontWeight: 800, width: 390, ...ellipsis }),
          text(`${m.vs}  ·  ${ukTime(m.kickoff_at)}`, { color: C.low, fontSize: 25, marginTop: 6, width: 390, ...ellipsis })),
        slopeDraw(m.move, max, c, 130, 64, seg(t, 5.4 + i * 0.35, 6.2 + i * 0.35, easeInOut), { dots: false, stroke: 4 }),
        h('div', { flexDirection: 'column', alignItems: 'flex-end', marginLeft: 'auto' },
          h('div', { alignItems: 'center', gap: 6 }, tri(m.move > 0, c, 20), text(pct(Math.abs(m.move) * p), { color: c, fontSize: 42, fontWeight: 800, lineHeight: 1 })),
          text(`${m.open.toFixed(2)} to ${m.now.toFixed(2)}`, { color: C.low, fontSize: 24, marginTop: 6 })),
      ] };
    };
    return layer({ opacity: 1 - out, transform: `translateY(${Math.round(-out * 120)}px)` },
      topBar(seg(t, 2.6, 3.0), 'MARKET PULSE · TODAY'),
      h('div', { flexDirection: 'column', padding: `38px ${PAD}px 28px`, ...rise(seg(t, 2.8, 3.3)) },
        metal('Biggest price moves', 78, { spacing: -2.5 }),
        text('Match-result price across 3+ bookmakers, open to now.', { color: C.low, fontSize: 25, marginTop: 14 })),
      cutCard({ cut: 16, margin: `0 ${PAD}px`, padding: '30px 34px 26px', ...rise(seg(t, 2.95, 3.45), 60) },
        h('div', { alignItems: 'center', justifyContent: 'space-between' },
          h('div', { alignItems: 'center', gap: 14 }, tag(up ? 'Drifted' : 'Shortened', color, C.card), K.koChip(top.kickoff_at, C.card)),
          kicker('BIGGEST MOVE', color)),
        h('div', { alignItems: 'center', justifyContent: 'space-between', marginTop: 24 },
          h('div', { alignItems: 'center', gap: 20 },
            sideBadge(top.side, 76),
            h('div', { flexDirection: 'column', maxWidth: 440 },
              text(top.side, { color: C.ink, fontSize: 52, fontWeight: 800, letterSpacing: -1.5, lineHeight: 1.05 }),
              text(top.vs, { color: C.mid, fontSize: 28, marginTop: 8 }))),
          h('div', { alignItems: 'center', gap: 8 }, tri(up, color, 40),
            text(pct(Math.abs(top.move) * q), { color, fontSize: 124, fontWeight: 800, letterSpacing: -6, lineHeight: 0.9 }))),
        h('div', { marginTop: 16 }, slopeDraw(top.move, max, color, INNER - 68, 84, q)),
        h('div', { justifyContent: 'space-between', marginTop: 8 },
          h('div', { flexDirection: 'column' }, kicker('OPENED'), text(top.open.toFixed(2), { color: C.mid, fontSize: 40, fontWeight: 700 })),
          h('div', { flexDirection: 'column', alignItems: 'flex-end', opacity: seg(t, 4.3, 4.7) }, kicker('NOW', color), text(top.now.toFixed(2), { color: C.ink, fontSize: 46, fontWeight: 800 })))),
      shown.length ? h('div', { padding: `30px ${PAD}px 16px`, opacity: seg(t, 4.9, 5.3) }, kicker('ALSO MOVING')) : null,
      shown.length ? listCard(shown.map(row)) : null);
  };

  const end = t => (t < 9.3 ? null : endCard(t, 9.3, {
    color,
    lead: 'Watch every price as it moves',
    big: String(all.length), bigNote: all.length === 1 ? 'big move on today\'s games' : 'big moves on today\'s games',
    url: 'maxedge.live',
    caveat: 'A move shows where the money went, not who will win.',
  }));

  return { duration: DURATION, frameAt: t => frame(t, hook(t), card(t), end(t)) };
}

// ── film 3: edge table ──────────────────────────────────────────────────────

/**
 * s: lib/edgeTable.edgeSummary. The hook is the honest finding drawn as a
 * picture: every ranked club as a dot, the few past two standard errors lit,
 * and how many luck alone would light.
 */
function edgeFilm(s, { season, label }) {
  const top = s.top.slice(0, 5), bottom = s.bottom.slice(0, 5);
  const max = Math.max(...[...top, ...bottom].map(t => Math.abs(t.edgePoints)), 0);
  const n = s.ranked, lit = s.clearNominal ?? 0, luck = Math.round(Number(s.expectedByChance ?? 0));
  const COLS = 12, DOT = 52, DG = 20;

  const dots = (t) => {
    const rows = Math.ceil(n / COLS);
    let svg = '';
    const width = COLS * DOT + (COLS - 1) * DG, height = rows * DOT + (rows - 1) * DG;
    for (let i = 0; i < n; i++) {
      const cx = (i % COLS) * (DOT + DG) + DOT / 2, cy = Math.floor(i / COLS) * (DOT + DG) + DOT / 2;
      const appear = seg(t, 0.1 + (i / n) * 0.8, 0.3 + (i / n) * 0.8);
      if (appear <= 0) continue;
      const r = (DOT / 2 - 4) * appear;
      const isLit = i >= n - lit && seg(t, 1.2, 1.5) > 0;
      const isLuck = i >= n - luck && i < n - lit && seg(t, 1.9, 2.2) > 0;
      if (isLit) {
        const g = seg(t, 1.2, 1.5);
        svg += `<circle cx="${cx}" cy="${cy}" r="${r + 4 * Math.sin(g * Math.PI)}" fill="${C.green}"/>`;
      } else if (isLuck) {
        svg += `<circle cx="${cx}" cy="${cy}" r="${r - 2}" fill="none" stroke="${C.mid}" stroke-width="4" stroke-opacity="${seg(t, 1.9, 2.2)}"/>`;
      } else {
        svg += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${C.track}"/>`;
      }
    }
    return svgImg(width, height, svg);
  };

  const hook = t => {
    if (t > 3.2) return null;
    const out = seg(t, 2.75, 3.2, easeInOut);
    return layer({ padding: `0 ${PAD}px`, justifyContent: 'center', opacity: 1 - out, transform: `translateY(${Math.round(-out * 80)}px)` },
      markTop(1),
      text('CAN ANY CLUB BEAT THE BOOKIES?', { color: C.green, fontSize: 32, fontWeight: 800, letterSpacing: 4, ...rise(seg(t, 0, 0.3)) }),
      t < 1.2
        ? h('div', { flexDirection: 'column', marginTop: 14 },
            counter(String(Math.round(n * seg(t, 0.1, 0.9, x => x))), 230, C.ink, { paddingRight: 24 }),
            text('clubs, each against its own closing price', { color: C.mid, fontSize: 40, fontWeight: 700, marginTop: 6, lineHeight: 1.2, ...rise(seg(t, 0.2, 0.6)) }))
        : h('div', { alignItems: 'flex-end', marginTop: 14, gap: 22 },
            counter(String(lit), 230, C.green, { transform: `scale(${(1 + 0.08 * Math.sin(seg(t, 1.2, 1.5) * Math.PI)).toFixed(3)})` }),
            text(`of ${n} clubs are clearly beating their closing price`, { color: C.ink, fontSize: 40, fontWeight: 700, marginBottom: 34, maxWidth: 560, lineHeight: 1.2, ...rise(seg(t, 1.2, 1.5)) })),
      h('div', { marginTop: 30, justifyContent: 'center' }, dots(t)),
      text(`Luck alone would give about ${luck}.`, { color: C.mid, fontSize: 40, fontWeight: 700, marginTop: 40, ...rise(seg(t, 1.9, 2.3)) }));
  };

  const ZONE = 300;
  const bar = (v, p) => {
    const half = ZONE / 2, pos = v >= 0, color = pos ? C.green : C.miss;
    const len = Math.max(1, Math.round(Math.min(1, Math.abs(v) / (max || 1)) * (half - 6) * easeOut(p)));
    const x = pos ? half : half - len;
    return svgImg(ZONE, 40, `<rect x="${half - 1.5}" y="0" width="3" height="40" fill="${C.lit}"/><rect x="${x}" y="6" width="${len}" height="28" fill="${color}"/>`);
  };

  const card = t => {
    if (t < 2.75 || t > 9.6) return null;
    const out = seg(t, 9.1, 9.6, easeInOut);
    const row = (tm, rank, i) => {
      const p = seg(t, 4.0 + i * 0.18, 4.6 + i * 0.18);
      const pos = tm.edgePoints >= 0;
      return h('div', { alignItems: 'center', height: 62, gap: 16, opacity: clamp(p * 1.6) },
        text(`${rank}`, { color: C.dim, fontSize: 24, fontWeight: 700, width: 46, justifyContent: 'flex-end' }),
        badgeImg(tm.team, 44),
        text(tm.team, { color: C.ink, fontSize: 30, fontWeight: 800, width: 300, ...ellipsis }),
        bar(tm.edgePoints, p),
        h('div', { marginLeft: 'auto', alignItems: 'baseline', gap: 16 },
          text(`${sgn(tm.profitUnits * p, 1)}u`, { color: C.low, fontSize: 24, width: 84, justifyContent: 'flex-end' }),
          text(sgn(tm.edgePoints * p), { color: pos ? C.green : C.miss, fontSize: 36, fontWeight: 800, width: 80, justifyContent: 'flex-end' })));
    };
    const stat = (v, l, c) => h('div', { flexDirection: 'column', flex: 1 },
      text(v, { color: c, fontSize: 64, fontWeight: 800, letterSpacing: -2.5, lineHeight: 1 }),
      text(l, { color: C.low, fontSize: 24, marginTop: 8 }));
    const k = seg(t, 3.2, 4.0, x => x);
    return layer({ opacity: 1 - out, transform: `translateY(${Math.round(-out * 120)}px)` },
      topBar(seg(t, 2.8, 3.2), `EDGE TABLE · ${season}`),
      h('div', { flexDirection: 'column', padding: `38px ${PAD}px 28px`, ...rise(seg(t, 3.0, 3.5)) },
        metal('Beating the close', 78, { spacing: -2.5 }),
        text("Wins above or below each club's own fair closing price.", { color: C.low, fontSize: 25, marginTop: 14 })),
      h('div', { gap: 28, margin: `0 ${PAD}px`, paddingBottom: 26, borderBottom: `1px solid ${C.border}`, ...rise(seg(t, 3.1, 3.6)) },
        stat(String(Math.round(n * k)), 'clubs ranked', C.ink),
        stat(String(Math.round(lit * k)), 'past 2 standard errors', C.green),
        stat(`~${Math.round(luck * k)}`, 'expected from luck', C.mid)),
      h('div', { flexDirection: 'column', margin: `0 ${PAD}px`, paddingTop: 18 },
        top.map((tm, i) => row(tm, i + 1, i)),
        h('div', { justifyContent: 'center', height: 44, opacity: seg(t, 5.0, 5.4) }, text(`${Math.max(0, n - top.length - bottom.length)} clubs in between`, { color: C.dim, fontSize: 22 })),
        bottom.map((tm, i) => row(tm, n - i, i + top.length + 1))));
  };

  const end = t => (t < 9.3 ? null : endCard(t, 9.3, {
    color: C.green,
    lead: 'Where does your club sit?',
    big: String(n), bigNote: 'clubs against their own closing price',
    url: 'maxedge.live/leagues',
    caveat: 'A table of the season so far, not a forecast.',
  }));

  return { duration: DURATION, frameAt: t => frame(t, hook(t), card(t), end(t)) };
}

// ── render ──────────────────────────────────────────────────────────────────

async function renderFrame(tree, { width = W, height = H } = {}) {
  const { default: satori } = await import('satori');
  const { Resvg } = require('@resvg/resvg-js');
  const svg = await satori(tree, { width, height, fonts: fonts() });
  return new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
}

module.exports = { trendsFilm, moversFilm, edgeFilm, renderFrame, FPS, DURATION, _ease: { seg, clamp },
  _parts: { seg, clamp, easeOut, easeInOut, HEAD, layer, rise, frame, topBar, markTop, footLine, counter, endCard } };
