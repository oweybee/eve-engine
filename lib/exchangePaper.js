'use strict';

/**
 * lib/exchangePaper.js: the UK exchange price test (owner, 26 Dec 2026).
 *
 * ONE QUESTION: would PRIME and EDGE calls made at Betfair Exchange, Smarkets
 * or Matchbook prices, after commission, beat the closing price? PAPER ONLY.
 * Nothing here can reach a board, the record, Discord or X, and
 * lib/marketAnchor EXCLUDED_BOOKS still stops an exchange setting a live price.
 *
 * THE RULES WERE FIXED BEFORE THE FIRST ENTRY. Changing one part-way makes the
 * result meaningless: start a new test (a new TEST_VERSION) instead.
 *
 *   fair      Pinnacle, Shin-de-vigged, as everywhere else
 *   price     the best of the three exchanges AFTER commission
 *   rung      the board's own scoreSignal and rungFor, on that price
 *   entry     PRIME or EDGE only, first sighting, never re-priced
 *   stake     MIN_STAKE or more available, or it does not count as a price
 *
 * Pure: no database, no network. paperTradeExchange.js does the reading and
 * writing.
 */

const ma = require('./marketAnchor');
const { scoreSignal } = require('./maxedge');
const { rungFor, isBacked } = require('./signalTier');

const TEST_VERSION = 'v1';
const ANCHOR_BOOK = 'pinnacle';

/** Share of winnings each exchange keeps on its standard UK plan. */
const COMMISSION = Object.freeze({
  betfair_ex_uk: 0.05,
  smarkets: 0.02,
  matchbook: 0.02,
});
const EXCHANGES = Object.freeze(Object.keys(COMMISSION));

/** Smallest stake available at the price for it to count as takeable. */
const MIN_STAKE = 50;
/** The replay the spec rests on used the last 24 hours before kickoff. */
const HORIZON_HOURS = 24;
const MIN_LEAD_MINUTES = 10;
/**
 * Bettable books that must also be quoting, as the live writers require:
 * lib/marketAnchor's six for the match result, and the two that
 * publish_new_market_signals() asks of over/under.
 */
const MIN_BOOKS = Object.freeze({ h2h: ma.THRESHOLDS.MIN_BOOKS, totals: 2 });
/** A stake reading must be this close in time to the quote it belongs to. */
const STAKE_WINDOW_MS = 5 * 60_000;

const BETTABLE = new Set(ma.BETTABLE_BOOKS);
const TAKEABLE = new Set(ma.TAKEABLE_BOOKS);

const LEGS = Object.freeze({
  h2h: ['home', 'draw', 'away'],
  totals: ['over', 'under'],
});
const COLUMN = Object.freeze({
  home: 'home_odds', draw: 'draw_odds', away: 'away_odds', over: 'home_odds', under: 'away_odds',
});

function num(x) {
  if (x == null || (typeof x === 'string' && x.trim() === '')) return NaN;
  const n = Number(x);
  return Number.isFinite(n) ? n : NaN;
}

/** The price after commission, which is only charged on the winnings. */
function netPrice(gross, book) {
  const g = num(gross);
  const c = COMMISSION[book];
  if (!(g > 1) || c === undefined) return null;
  return Math.round((1 + (g - 1) * (1 - c)) * 1e4) / 1e4;
}

const isHalfLine = l => Math.abs((num(l) * 2) % 2 - 1) < 1e-9;

/**
 * Qualifying entries for ONE fixture.
 *
 * @param {Array<object>} quotes  `odds_latest` rows, already inside the age
 *        limit. On totals, home_odds is OVER and away_odds is UNDER.
 * @returns {Array<object>} one entry per qualifying selection
 */
function evaluateFixture(quotes) {
  // Required here, not at the top: computeValues is the whole engine, and only
  // its marketSide() fallback is wanted. A copy would be a second scorer.
  const { marketSide } = require('../computeValues');

  const groups = new Map();
  for (const q of quotes ?? []) {
    if (!LEGS[q?.market]) continue;
    if (q.market === 'totals' && !isHalfLine(q.market_line)) continue;
    const line = q.market === 'totals' ? num(q.market_line) : null;
    const key = `${q.market}|${line ?? ''}`;
    if (!groups.has(key)) groups.set(key, { market: q.market, line, rows: [] });
    groups.get(key).rows.push(q);
  }

  const hits = [];
  for (const { market, line, rows } of groups.values()) {
    const legs = LEGS[market];
    const pin = rows.find(r => r.bookmaker === ANCHOR_BOOK);
    if (!pin) continue;
    const anchor = ma.fairFromAnchor(Object.fromEntries(legs.map(l => [l, pin[COLUMN[l]]])), legs);
    if (!anchor.fair) continue;
    const booksQuoting = new Set(rows.filter(r => BETTABLE.has(r.bookmaker)).map(r => r.bookmaker)).size;
    if (booksQuoting < MIN_BOOKS[market]) continue;

    // The panel the board would see if exchanges were admitted: UK books at
    // their price, exchanges at theirs after commission.
    const raw = {};
    const bestExchange = {};
    for (const leg of legs) {
      const allOdds = {};
      for (const r of rows) {
        const gross = num(r[COLUMN[leg]]);
        const p = COMMISSION[r.bookmaker] !== undefined ? netPrice(gross, r.bookmaker)
          : TAKEABLE.has(r.bookmaker) && gross > 1 ? gross : null;
        if (p === null) continue;
        allOdds[r.bookmaker] = p;
        if (COMMISSION[r.bookmaker] === undefined) continue;
        const cur = bestExchange[leg];
        if (!cur || p > cur.net || (p === cur.net && r.bookmaker < cur.book)) {
          bestExchange[leg] = { book: r.bookmaker, gross, net: p, row: r };
        }
      }
      const [book, price] = Object.entries(allOdds)
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] ?? [null, null];
      raw[leg] = { max_odds: price, max_book: book, allOdds };
    }
    const bestDevig = ma.devigProbs(Object.fromEntries(legs.map(l => [l, raw[l].max_odds])), legs);

    for (const leg of legs) {
      const ex = bestExchange[leg];
      if (!ex) continue;
      const fair = anchor.fair[leg];
      const edge = Math.round((fair * ex.net - 1) * 1e6) / 1e6;
      // The exchange price is the one being judged, even where a UK book is
      // longer, so the fallback must check itself against that price.
      const side = marketSide({
        raw: { ...raw, [leg]: { ...raw[leg], max_odds: ex.net, max_book: ex.book } },
        outcome: leg, bestDevig, outcomes: legs,
      });
      if (side.prob === null) continue;
      const scored = scoreSignal({
        detected_odds: ex.net, detected_edge: edge, model_prob: fair,
        market_prob: side.prob, model_architecture: 'MARKET_ANCHORED',
      });
      const row = { odds: ex.net, edge, mxs: scored.mxs };
      if (!isBacked(row)) continue;

      hits.push({
        market,
        market_line: line,
        selection: leg,
        exchange: ex.book,
        price_gross: ex.gross,
        commission: COMMISSION[ex.book],
        price_net: ex.net,
        fair_prob: scored.model_prob,
        market_prob: scored.market_prob,
        edge,
        mxs: scored.mxs,
        rung: rungFor(row),
        books_quoting: booksQuoting,
        best_uk_price: Math.max(0, ...Object.entries(raw[leg].allOdds)
          .filter(([b]) => TAKEABLE.has(b)).map(([, p]) => p)) || null,
        quoted_at: ex.row.confirmed_at,
        // When Pinnacle's price last moved in our feed. The two feeds refresh at
        // different times, so a gap can be a late Pinnacle price rather than a
        // generous exchange. Stored so the result can be split on it, never a rule.
        anchor_changed_at: pin.price_since ?? null,
        exchange_row: ex.row,
        anchor_row: pin,
      });
    }
  }
  return hits;
}

/**
 * Stake available for an entry, or null when it was not reported at THIS price
 * at about THIS moment. Null never counts as enough.
 */
function stakeFor(hit, limits) {
  const at = Date.parse(hit.quoted_at ?? '');
  for (const l of limits ?? []) {
    if (l.bookmaker !== hit.exchange || l.market !== hit.market || l.selection !== hit.selection) continue;
    if ((l.market_line == null ? null : num(l.market_line)) !== hit.market_line) continue;
    if (Math.abs(num(l.price) - hit.price_gross) > 0.0005) continue;
    if (!(Math.abs(Date.parse(l.seen_at ?? '') - at) <= STAKE_WINDOW_MS)) continue;
    const s = num(l.stake_available);
    return s >= 0 ? s : null;
  }
  return null;
}

/**
 * Was the price still there on the next check? Null until a LATER quote exists.
 * @param {object} entry  an exchange_paper_trades row
 * @param {object|undefined} quote  the current odds_latest row for that book
 */
function heldOnNextCheck(entry, quote) {
  if (!quote || !(Date.parse(quote.confirmed_at) > Date.parse(entry.quoted_at))) return null;
  const now = num(quote[COLUMN[entry.selection]]);
  if (!(now > 1)) return null;
  return now >= num(entry.price_gross) - 0.0005;
}

/** Result of a settled entry. Half-goal lines and 1X2 cannot push. */
function settle(entry, goalsHome, goalsAway) {
  const h = num(goalsHome), a = num(goalsAway);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
  const won = {
    home: h > a, draw: h === a, away: a > h,
    over: h + a > num(entry.market_line), under: h + a < num(entry.market_line),
  }[entry.selection];
  if (won === undefined) return null;
  return { result: won ? 'win' : 'loss', pl_units: won ? Math.round((num(entry.price_net) - 1) * 1e4) / 1e4 : -1 };
}

/** ln(price / margin-free close), as every other paper trade measures it. */
function noVigClv(priceNet, closeNoVig) {
  const p = num(priceNet), c = num(closeNoVig);
  return p > 1 && c > 1 ? Math.round(Math.log(p / c) * 1e4) / 1e4 : null;
}

/**
 * Stake available per exchange selection, from one Odds API event asked for
 * with includeBetLimits=true. The field is `bet_limit` on an outcome.
 */
function parseExchangeLimits(event, seenAt = new Date().toISOString()) {
  const out = [];
  for (const bm of event?.bookmakers ?? []) {
    const book = String(bm?.key ?? '').toLowerCase();
    if (COMMISSION[book] === undefined) continue;
    for (const mk of bm.markets ?? []) {
      const h2h = mk.key === 'h2h';
      if (!h2h && mk.key !== 'totals' && mk.key !== 'alternate_totals') continue;
      for (const o of mk.outcomes ?? []) {
        const name = String(o?.name ?? '');
        const selection = h2h
          ? (name === event.home_team ? 'home' : name === event.away_team ? 'away' : /^draw$/i.test(name) ? 'draw' : null)
          : (/^over$/i.test(name) ? 'over' : /^under$/i.test(name) ? 'under' : null);
        const price = num(o?.price), stake = num(o?.bet_limit);
        if (!selection || !(price > 1) || !(stake >= 0)) continue;
        if (!h2h && !isHalfLine(o.point)) continue;
        out.push({
          bookmaker: book, market: h2h ? 'h2h' : 'totals', market_line: h2h ? null : num(o.point),
          selection, price, stake_available: stake, seen_at: seenAt,
        });
      }
    }
  }
  return out;
}

module.exports = {
  evaluateFixture, netPrice, stakeFor, heldOnNextCheck, settle, noVigClv, parseExchangeLimits,
  TEST_VERSION, ANCHOR_BOOK, EXCHANGES, COMMISSION, MIN_STAKE, MIN_BOOKS,
  HORIZON_HOURS, MIN_LEAD_MINUTES, STAKE_WINDOW_MS,
};
