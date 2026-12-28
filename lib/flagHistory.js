'use strict';

/**
 * lib/flagHistory — what happened after the flags we have already posted.
 *
 * A flag states a fact ("the favourite is behind") and leaves the obvious
 * question open. This answers it with finished games: the view
 * v_inplay_flag_outcomes grades every posted flag against the final result, and
 * this counts the ones raised in the same part of the match.
 *
 * COUNTED, NEVER TYPED. The figures are read at the start of each run, so they
 * move as games finish. It describes past games only: no percentage for the
 * live match, no price, nothing to act on. Under MIN_GAMES it says nothing.
 */

const MIN_GAMES = 50;
const PAGE = 1000;

const periodOf = (minute, period) => (period === '1H' || period === 'HT' ? '1H' : period === '2H'
  ? (minute != null && minute > 60 ? '61+' : '46-60')
  : minute == null ? null : minute <= 45 ? '1H' : minute <= 60 ? '46-60' : '61+');

const WHEN = { '1H': 'before the break', '46-60': 'early in the second half', '61+': 'in the last half hour' };

const COPY = {
  'fav-trailing': { question: 'Do favourites get back into it?',
    answer: w => `Favourites we flagged behind ${w} who went on to draw or win.` },
  pressure: { question: 'Does the goal usually come?',
    answer: w => `Teams on top like this ${w} who scored later in the game.` },
  'red-card': { question: 'How much does a red card hurt?',
    answer: w => `Red cards ${w} where the other side scored more from then on.` },
  'goals-due': { question: 'Does it stay goalless?',
    answer: w => `Games like this, goalless ${w}, that had a goal by the end.` },
};

/** Rows of the view -> Map<'kind|period', { yes, n }>. Void and pending rows are not results. */
function tally(rows) {
  const out = new Map();
  for (const r of rows ?? []) {
    if (!['yes', 'no', 'level'].includes(r.outcome) || r.est_minute == null) continue;
    const key = `${r.kind}|${periodOf(Number(r.est_minute), null)}`;
    const t = out.get(key) ?? { yes: 0, n: 0 };
    t.n++;
    if (r.outcome === 'yes') t.yes++;
    out.set(key, t);
  }
  return out;
}

/** The history line for one live flag, or null when there is too little to say. */
function historyFor(table, match, flag) {
  const copy = COPY[flag?.kind], p = periodOf(match?.minute ?? null, match?.period ?? null);
  const t = copy && p ? table?.get(`${flag.kind}|${p}`) : null;
  if (!t || t.n < MIN_GAMES) return null;
  return { question: copy.question, answer: copy.answer(WHEN[p]), yes: t.yes, n: t.n };
}

/** Read the view. A failed read returns an empty table: the post goes out without the line. */
async function loadHistory(supabase) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('v_inplay_flag_outcomes')
      .select('match_id, flag_key, kind, est_minute, outcome')
      .order('match_id').order('flag_key').range(from, from + PAGE - 1);
    if (error) { console.log(`[inplayFlags] flag history read failed (${error.message})`); return new Map(); }
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return tally(rows);
  }
}

module.exports = { tally, historyFor, loadHistory, periodOf, MIN_GAMES };
