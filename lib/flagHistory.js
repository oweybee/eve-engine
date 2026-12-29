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

/**
 * 23 "favourite behind" flags raised on a goal that was then struck off: the
 * favourite was never behind, so 19 of them graded as a comeback (29 Dec 2026).
 * A closed list, not a rule: since 27 Dec a post waits five minutes for the goal
 * to stand (lib/inplayFlags.settled), and no such flag has been raised since.
 * Found by: no goal in match_events for the other side by est_minute + 3.
 */
const STRUCK_OFF = new Set([
  '2029ab70-ea76-4f90-a840-9c5c8122c71f', '87488ba3-ee30-48b3-a69c-7d09d5984e18',
  '1dfd9e2a-5915-480c-ae27-44097074b9f5', '31a2bb09-cdbd-41e8-9cbc-60037a143973',
  'e7d840c9-aeee-40fd-9c8c-ab06235203ec', '0ad0bb37-b6fa-4d63-a3bb-154246bdb0a2',
  'ef1e3ec6-8a9f-4484-909e-524379e5bea3', '90f02535-0530-4cfa-808d-81b5bfb2e744',
  '9869d38f-edc5-41bb-bd57-8328da7fa231', '6cc71188-f33c-432c-8fec-2d5be0d1200e',
  '14b5b6af-faeb-44db-af55-f910ab94530d', '429f1e5f-70e0-4aaa-91c1-409240f347bc',
  'f6cda006-56d5-4fe8-8c1e-34f1e2aa9289', '7472cf03-8504-4a10-aac1-c892f851b501',
  '3a32ce09-e4ef-43d7-af42-04ca95f2bc16', '23ddc4e4-e0f5-454e-811b-df5c0ed543f6',
  '83c8d598-d8f3-4b0a-942e-d892f4d25c67', '1ace101e-2405-43e7-8e6f-ba66f000b667',
  'a46388bb-477a-4af7-88ac-0b3598acbd61', '084f183d-a530-473b-b54d-c28bb3dc7bf0',
  'a7c7f341-e0ef-45df-b5e3-cf0e9e5d20b0', '7fd35091-c403-4f9b-b91d-b2d51bb9f941',
  'a0b4295c-a577-4b00-aebd-bf88e4492740',
]);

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
  out.graded = new Set();                      // 'match|flag' of every row counted
  for (const r of rows ?? []) {
    if (!['yes', 'no', 'level'].includes(r.outcome) || r.est_minute == null) continue;
    if (r.kind === 'fav-trailing' && STRUCK_OFF.has(r.match_id)) continue;
    const key = `${r.kind}|${periodOf(Number(r.est_minute), null)}`;
    const t = out.get(key) ?? { yes: 0, n: 0 };
    t.n++;
    if (r.outcome === 'yes') t.yes++;
    out.graded.add(`${r.match_id}|${r.flag_key}`);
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

const RESULT_COPY = {
  'fav-trailing': (w, name, hit, rest) => `Flagged behind ${w} and drew or won. ${name} are one of ${hit ? 'them' : `the ${rest} that didn't`}.`,
  pressure: (w, name, hit, rest) => `Teams on top ${w} who scored later. ${name} are one of ${hit ? 'them' : `the ${rest} that didn't`}.`,
  'red-card': (w, name, hit, rest) => `Red cards ${w} where the other side then scored more. ${hit ? 'This is one of them' : `This is one of the ${rest} where they didn't`}.`,
  'goals-due': (w, name, hit, rest) => `Games goalless ${w} that had a goal by the end. This is ${hit ? 'one of them' : `one of the ${rest} that didn't`}.`,
};

/**
 * The same count for the follow-up card, with this game in it. The view may
 * not have graded it yet (it waits for the results feed), so it is added here
 * once and never twice.
 */
function historyWithResult(table, { kind, minute, name, outcome, matchId, flagKey }) {
  const p = periodOf(minute, null), t = table?.get(`${kind}|${p}`);
  if (!t || !RESULT_COPY[kind]) return null;
  const counted = table.graded?.has(`${matchId}|${flagKey}`);
  const hit = outcome === 'yes';
  const n = t.n + (counted ? 0 : 1), yes = t.yes + (counted || !hit ? 0 : 1);
  if (n < MIN_GAMES) return null;
  return { question: COPY[kind].question, answer: RESULT_COPY[kind](WHEN[p], name, hit, n - yes), yes, n };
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

module.exports = { STRUCK_OFF, tally, historyFor, historyWithResult, loadHistory, periodOf, MIN_GAMES };
