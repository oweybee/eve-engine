'use strict';

/**
 * lib/exchangeHold.js: do not call it value when the exchanges say it is not
 * (owner, 26 Dec 2026).
 *
 * WHY. A pick is value only against Pinnacle, and our Pinnacle price is often
 * late: inside six hours of kickoff it changes about every 175 minutes in our
 * feed against 33 for Smarkets. When the market moves in between, UK books look
 * generous when they have only moved first. Replayed over 9 to 26 Dec, 21 of
 * the 22 match-result PRIME and EDGE picks that could be checked were worse
 * than the exchanges' fair price at the moment they were flagged.
 *
 * WHAT. For a leg that would be PRIME or EDGE: if two or more exchanges have
 * been seen since Pinnacle last moved, and the UK price is below their
 * margin-free price, the leg is graded against the exchanges instead. Its edge
 * is then negative, so it is not a pick, is not recorded and is not alerted.
 * Nothing is remembered: the next run asks again from scratch.
 *
 * AN EXCHANGE STILL CANNOT MAKE A PICK. It can only take one away. It never
 * sets a best price (lib/marketAnchor EXCLUDED_BOOKS) and never raises an edge.
 *
 * NO EXCHANGE PRICE MEANS NO HOLD. Corners, cards and handicaps have none.
 *
 * SQL twin: exchange_fair_prob() and exchange_says_no() in migration 210, which
 * guard every other writer of value_signals. Change both together.
 */

const { devigProbs } = require('./marketAnchor');

const EXCHANGES = Object.freeze(['betfair_ex_uk', 'smarkets', 'matchbook']);
const MIN_EXCHANGES = 2;
/** 97% of exchange 1X2 books sit under 1.06. Wider than this, nobody is trading. */
const MAX_OVERROUND = 1.08;

/**
 * Six hours, as replayed, and NOT the board's 15 minutes. The question is which
 * price is newer, and an exchange price seen since Pinnacle last moved stays the
 * newer one. On the shorter limit the hold would lapse between two reads of the
 * exchanges and let the same late-Pinnacle pick straight through.
 */
const MAX_AGE_MS = 6 * 3_600_000;

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * The exchanges' fair probability per leg, or null when they cannot be trusted
 * to answer.
 *
 * @param {Array<{bookmaker:string, prices:Record<string,number>, seenAt:string}>} quotes
 * @param {string[]} legs
 * @param {{now:number, kickoffAt:string, pinnacleMovedAt:string}} when
 * @returns {{fair: Record<string, number>, exchanges: string[]}|null}
 */
function exchangeFair(quotes, legs, { now, kickoffAt, pinnacleMovedAt }) {
  if (!(Date.parse(kickoffAt ?? '') > now)) return null;                      // in play, or no kickoff
  const moved = Date.parse(pinnacleMovedAt ?? '');
  if (!Number.isFinite(moved)) return null;

  const views = [];
  for (const q of quotes ?? []) {
    if (!EXCHANGES.includes(q.bookmaker)) continue;
    const seen = Date.parse(q.seenAt ?? '');
    if (!(seen > moved) || !(now - seen <= MAX_AGE_MS)) continue;
    const d = devigProbs(q.prices, legs);
    if (!d.fair || !(d.overround <= MAX_OVERROUND)) continue;
    views.push({ book: q.bookmaker, fair: d.fair });
  }
  if (views.length < MIN_EXCHANGES) return null;
  return {
    fair: Object.fromEntries(legs.map(l => [l, median(views.map(v => v.fair[l]))])),
    exchanges: views.map(v => v.book),
  };
}

module.exports = { exchangeFair, EXCHANGES, MIN_EXCHANGES, MAX_OVERROUND, MAX_AGE_MS };
