'use strict';
/**
 * lib/oddsApiSchedule.js — WHICH leagues The Odds API is asked about on a run.
 *
 * One request returns every upcoming event in a league, so the cost driver is
 * how often each LEAGUE is polled, not how many fixtures there are. The old
 * loop polled every resolved league (~38) on every engine run until the day's
 * ceiling was hit. Measured over the 30 days to 9 Dec 2026 that is ~2,900
 * credits a day of demand, and the ceiling then burned the day's allocation
 * by mid-morning on leagues with nothing on, leaving the evening kickoffs
 * (the ones a reader is about to bet on) unpriced.
 *
 * This decides it per league instead:
 *   1. a league with no fixture inside the horizon is NOT polled at all;
 *   2. a league that has one is re-polled on an interval set by how close its
 *      SOONEST kickoff is (tighter near kickoff, where prices move and
 *      signals are acted on);
 *   3. due leagues are ordered soonest-kickoff first, so if the day's credits
 *      run short it is the far-off fixtures that go without, never tonight's.
 *
 * Measured against the real calendar (30 days, engine runs every ~34 min,
 * 38 sport keys): the tiers below come to ~390 credits a day at 2 credits a
 * request, ~11,600 a month. The monthly pacer in lib/oddsApiBudget stays on
 * top as the backstop; this is what stops the waste, the pacer is what stops
 * an overspend.
 *
 * The last-poll time per sport key lives in engine_state ('odds_api_polls'),
 * so it survives across runs and two overlapping runs read the same clock.
 */

/** [hours to the league's soonest kickoff, minutes between polls]. */
const TIERS = Object.freeze([
  Object.freeze({ key: 'closing', untilHours: 3,  everyMin: 30 }),
  Object.freeze({ key: 'dayof',   untilHours: 12, everyMin: 90 }),
  Object.freeze({ key: 'near',    untilHours: 36, everyMin: 120 }),   // 240 until 11 Dec 2026: credit was going unspent
  Object.freeze({ key: 'far',     untilHours: 72, everyMin: 720 }),
]);

/**
 * The engine's cron is a request, not a promise (median gap ~34 min against a
 * 15 min schedule), so a league due "every 30 minutes" is checked at 28 and 36.
 * Without slack it would wait for the run after, doubling the closing interval.
 */
const SLACK = 0.85;

/** The tier for a league whose soonest fixture is `hours` away, or null. */
function tierFor(hours, tiers = TIERS) {
  if (!Number.isFinite(hours) || hours < 0) return null;
  return tiers.find(t => hours <= t.untilHours) ?? null;
}

/**
 * Corpus key → `name|country` of the league row in our `leagues` table. Read
 * off lib/trackedLeagues so a renamed or re-keyed league moves here with it;
 * the cups carry no corpus key there, so they are named explicitly.
 */
function leagueKeyIndex(tracked) {
  const out = new Map();
  for (const l of tracked) {
    if (l.corpusKey) out.set(l.corpusKey, `${l.name}|${l.country}`);
  }
  const cups = {
    ucl: 'UEFA Champions League|World',
    uel: 'UEFA Europa League|World',
    uecl: 'UEFA Europa Conference League|World',
    eng_league_cup: 'League Cup|England',
    fa_cup: 'FA Cup|England',
  };
  for (const [k, v] of Object.entries(cups)) out.set(k, v);
  return out;
}

/**
 * Decide this run's polls.
 *
 * @param {object} p
 * @param {Array<[string,string]>} p.leagues  [corpusKey, sportKey] resolved this run
 * @param {Map<string,number>}     p.soonest  corpusKey → soonest upcoming kickoff (ms)
 * @param {Record<string,string>}  p.lastPolled sportKey → ISO time of last poll
 * @param {number} p.now           ms
 * @returns {{ due: Array<{corpusKey, sportKey, hours, tier}>, waiting: number, idle: number }}
 *   `due` is sorted soonest kickoff first. `waiting` had a fixture but was
 *   polled recently enough; `idle` had nothing inside the horizon.
 */
function planPolls({ leagues, soonest, lastPolled = {}, now = Date.now(), tiers = TIERS }) {
  const due = [];
  let waiting = 0, idle = 0;
  for (const [corpusKey, sportKey] of leagues) {
    const ko = soonest.get(corpusKey);
    const hours = ko != null ? (ko - now) / 3_600_000 : null;
    const tier = hours != null ? tierFor(hours, tiers) : null;
    if (!tier) { idle++; continue; }
    const last = Date.parse(lastPolled[sportKey] ?? '');
    if (Number.isFinite(last) && now - last < tier.everyMin * 60_000 * SLACK) { waiting++; continue; }
    due.push({ corpusKey, sportKey, hours, tier: tier.key });
  }
  due.sort((a, b) => a.hours - b.hours);
  return { due, waiting, idle };
}

module.exports = { TIERS, SLACK, tierFor, leagueKeyIndex, planPolls };
