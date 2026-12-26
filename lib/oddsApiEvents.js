'use strict';
/**
 * lib/oddsApiEvents.js — The Odds API's PER-MATCH markets (owner, 17 Dec 2026:
 * "add the other markets using the current source").
 *
 * The bulk /odds endpoint only carries featured markets (h2h, totals). BTTS,
 * draw no bet, double chance, corners and cards are per-event only:
 *   GET /v4/sports/{sport}/events/{eventId}/odds?markets=...
 * and cost 1 credit per market THAT RETURNS DATA, per region. Asking for all
 * five on a match no UK book prices for cards costs 4, not 5.
 *
 * So cost scales with FIXTURES, not leagues, and this module keeps it bounded:
 *   - only fixtures inside 24h of kickoff (the same window API-Football's
 *     extras use, and inside the owner's 48h priority);
 *   - at most three polls per fixture: once when it enters the 24h window, once
 *     at 6h, once more inside 3h. The 6h poll was added on 26 Dec 2026: a quote
 *     is only trusted for 3h (price_freshness_policy), and on Boxing Day all 54
 *     fixtures were bought just after midnight, so by breakfast every UK-book
 *     draw no bet, double chance, corners and cards price had aged out;
 *   - soonest kickoff first, so a short day drops tomorrow's games, not
 *     tonight's;
 *   - the caller caps it per run and against a share of the day's ceiling.
 *
 * Rows come back in the shapes the tables already hold, so nothing downstream
 * changes:
 *   odds        totals  home_odds=over, away_odds=under, market_line=half-goal line (0.5-5.5)
 *               btts    home_odds=Yes, away_odds=No
 *   odds_extra  dnb     home_odds=home, away_odds=away
 *               dc      home_odds=1X, draw_odds=12, away_odds=X2
 *               corners home_odds=over, away_odds=under, market_line=line (6-14)
 *               cards   home_odds=over, away_odds=under, market_line=line (1.5-7)
 * (the same conventions refresh-odds uses for API-Football's bets 8/2/12/45/80).
 */

const EVENT_MARKETS = Object.freeze([
  'alternate_totals', 'btts', 'draw_no_bet', 'double_chance', 'alternate_totals_corners', 'alternate_totals_cards',
]);

/** [hours to kickoff, minutes between polls of one fixture]. */
const EVENT_TIERS = Object.freeze([
  Object.freeze({ key: 'closing', untilHours: 3,  everyMin: 240 }),
  Object.freeze({ key: 'matchday', untilHours: 6, everyMin: 240 }),
  Object.freeze({ key: 'dayof',   untilHours: 24, everyMin: 24 * 60 }),
]);

const LINE_RANGE = Object.freeze({ totals: [0.5, 5.5], corners: [6, 14], cards: [1.5, 7] });
const isHalf = (L) => Number.isFinite(L) && Math.abs((L * 2) % 2 - 1) < 1e-9;

const isWholeOrHalf = (L) => Number.isFinite(L) && Math.abs(L * 2 - Math.round(L * 2)) < 1e-9;
const price = (v) => { const n = Number(v); return Number.isFinite(n) && n > 1 && n <= 999 ? n : null; };

/** Markets to ask for, from an env override; unknown keys are kept (the API decides). */
function eventMarkets(env) {
  const list = String(env ?? '').split(',').map(s => s.trim()).filter(Boolean);
  return (list.length ? list : EVENT_MARKETS).join(',');
}

/**
 * Which fixtures to ask about this run.
 * @param {Array<{id, sportKey, commence, matchId}>} events  known Odds API events
 * @param {Record<string,string>} lastPolled  eventId → ISO time of last per-match poll
 * @returns {Array} due events with `hours`, soonest first
 */
function planEventPolls({ events, lastPolled = {}, now = Date.now(), tiers = EVENT_TIERS, slack = 0.85 }) {
  const due = [];
  for (const ev of events ?? []) {
    if (!ev?.id || !ev.sportKey || !ev.matchId) continue;
    const ko = Date.parse(ev.commence ?? '');
    if (!Number.isFinite(ko)) continue;
    const hours = (ko - now) / 3_600_000;
    if (hours <= 0) continue;
    const tier = tiers.find(t => hours <= t.untilHours);
    if (!tier) continue;
    const last = Date.parse(lastPolled[ev.id] ?? '');
    if (Number.isFinite(last) && now - last < tier.everyMin * 60_000 * slack) continue;
    due.push({ ...ev, hours, tier: tier.key });
  }
  return due.sort((a, b) => a.hours - b.hours);
}

/** Drop poll clocks for fixtures that have kicked off, so the store cannot grow for ever. */
function prunePolls(lastPolled, liveIds) {
  const out = {};
  for (const [k, v] of Object.entries(lastPolled ?? {})) if (liveIds.has(k)) out[k] = v;
  return out;
}

/** Who a double-chance part names: H, D or A, or null. */
function dcSide(part, home, away) {
  const p = String(part ?? '').trim().toLowerCase();
  if (!p) return null;
  if (p === 'draw' || p === 'x') return 'D';
  if (p === String(home ?? '').trim().toLowerCase() || p === '1' || p === 'home') return 'H';
  if (p === String(away ?? '').trim().toLowerCase() || p === '2' || p === 'away') return 'A';
  return null;
}

/** Over/Under rows for every whole or half line in range, both sides required. */
function overUnderRows(book, market, outcomes, [lo, hi]) {
  const byLine = new Map();
  for (const o of outcomes ?? []) {
    const L = Number(o.point);
    if (!isWholeOrHalf(L) || L < lo || L > hi) continue;
    const side = /^over$/i.test(o.name ?? '') ? 'over' : /^under$/i.test(o.name ?? '') ? 'under' : null;
    if (!side) continue;
    const e = byLine.get(L) ?? {};
    e[side] = price(o.price);
    byLine.set(L, e);
  }
  const rows = [];
  for (const [L, e] of byLine) {
    if (e.over && e.under) {
      rows.push({ bookmaker: book, market, market_line: L, home_odds: e.over, draw_odds: null, away_odds: e.under });
    }
  }
  return rows;
}

/**
 * One per-event response → { odds: [...btts rows], extra: [...odds_extra rows] }.
 * A market missing a side is dropped, never half-written.
 */
function parseEventMarkets(event) {
  const odds = [], extra = [];
  const home = event?.home_team, away = event?.away_team;
  for (const bm of event?.bookmakers ?? []) {
    const book = String(bm.key ?? '').toLowerCase();
    if (!book) continue;
    for (const mk of bm.markets ?? []) {
      const outs = mk.outcomes ?? [];
      if (mk.key === 'btts') {
        let yes = null, no = null;
        for (const o of outs) {
          if (/^yes$/i.test(o.name ?? '')) yes = price(o.price);
          else if (/^no$/i.test(o.name ?? '')) no = price(o.price);
        }
        if (yes && no) odds.push({ bookmaker: book, market: 'btts', market_line: null, home_odds: yes, draw_odds: null, away_odds: no });
      } else if (mk.key === 'alternate_totals' || mk.key === 'totals') {
        // Goals over/under. Half-goal lines only, as `odds` stores them for
        // API-Football (a whole line has a push and is a different bet).
        for (const r of overUnderRows(book, 'totals', outs, LINE_RANGE.totals)) {
          if (isHalf(r.market_line)) odds.push(r);
        }
      } else if (mk.key === 'draw_no_bet') {
        let h = null, a = null;
        for (const o of outs) {
          if (o.name === home) h = price(o.price);
          else if (o.name === away) a = price(o.price);
        }
        if (h && a) extra.push({ bookmaker: book, market: 'dnb', market_line: null, home_odds: h, draw_odds: null, away_odds: a });
      } else if (mk.key === 'double_chance') {
        const got = {};
        for (const o of outs) {
          const parts = String(o.name ?? '').split(/\s*(?:\/|\bor\b|&)\s*/i).filter(Boolean);
          if (parts.length !== 2) continue;
          const sides = parts.map(p => dcSide(p, home, away));
          if (sides.includes(null) || sides[0] === sides[1]) continue;
          const key = sides.sort().join('');   // AD, AH, DH
          got[key] = price(o.price);
        }
        const r = { bookmaker: book, market: 'dc', market_line: null,
                    home_odds: got.DH ?? null, draw_odds: got.AH ?? null, away_odds: got.AD ?? null };
        if (r.home_odds && r.draw_odds && r.away_odds) extra.push(r);
      } else if (mk.key === 'alternate_totals_corners') {
        extra.push(...overUnderRows(book, 'corners', outs, LINE_RANGE.corners));
      } else if (mk.key === 'alternate_totals_cards') {
        extra.push(...overUnderRows(book, 'cards', outs, LINE_RANGE.cards));
      }
    }
  }
  return { odds, extra };
}

/** Credits the API will charge: distinct markets that came back, × regions. */
function eventCost(event, regions) {
  const keys = new Set();
  for (const bm of event?.bookmakers ?? []) for (const mk of bm.markets ?? []) keys.add(mk.key);
  const r = String(regions ?? '').split(',').filter(Boolean).length || 1;
  return keys.size * r;
}

module.exports = {
  EVENT_MARKETS, EVENT_TIERS, LINE_RANGE,
  eventMarkets, planEventPolls, prunePolls, parseEventMarkets, eventCost,
};
