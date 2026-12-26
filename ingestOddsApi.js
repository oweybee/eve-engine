/**
 * ingestOddsApi.js — The Odds API ingest: UK soft-book BREADTH.
 *
 * Complements ingestOdds.js (API-Football) rather than replacing it. Writes into
 * the same `odds` table under each book's own key, so computeValues /
 * computeModelBoard automatically pick the best price across the UNION of both
 * feeds — no downstream changes.
 *
 * WHY IT'S CHEAP
 * One request per league returns every upcoming event with every bookmaker, so
 * cost scales with leagues × polls, not fixtures. And because API-Football
 * already supplies high-frequency polling, we only need The Odds API often
 * enough to know where the soft books sit. Paced against
 * ODDS_API_MONTHLY_CREDITS (default 20,000). The figures below were the 100K
 * sizing when this was first written:
 *
 *   pre-match  ~13 polls/league/day, regions=uk, markets=h2h,totals  ≈ 19k/mo
 *   in-play     60s while matches are live, markets=h2h              ≈ 62k/mo
 *
 * HARD CREDIT GUARD
 * Every response returns x-requests-remaining — the authoritative counter. We
 * persist it and refuse to issue another request once ODDS_API_RESERVE credits
 * remain, so a misconfigured loop cannot drain the month. The free /v4/sports
 * catalogue call is used to resolve sport keys, so a renamed key surfaces as a
 * logged warning instead of a silently dropped league.
 *
 * Usage:
 *   node ingestOddsApi.js                 # pre-match sweep
 *   node ingestOddsApi.js --inplay        # live sweep (h2h only)
 *   node ingestOddsApi.js --dry-run
 */
'use strict';

const { getClient } = require('./lib/supabaseClient');
const { clubKey } = require('./lib/lambdaBoard');
const { pageAll } = require('./lib/pagedRead');
const {
  httpGetJson, quotaFromHeaders, requestCost, canSpend, mapSportKeys, parseEvent,
} = require('./lib/oddsApi');
const { planDailySpend, dailyLedger, withinDailyBudget } = require('./lib/oddsApiBudget');
const { planPolls, leagueKeyIndex } = require('./lib/oddsApiSchedule');
const { trackedLeagues } = require('./lib/trackedLeagues');
const { parseExchangeLimits } = require('./lib/exchangePaper');
const { eventMarkets, planEventPolls, prunePolls, parseEventMarkets, eventCost } = require('./lib/oddsApiEvents');
// The API-Football ingest's change-log machinery, reused rather than restated:
// `odds` is a price-CHANGE log, and a second writer that inserted every quote
// on every poll would turn it back into the 466k-rows-a-day noise of 10 Oct.
const { prefetchLastOdds, oddsHaveMoved, insertOddsRows, confirmLatest } = require('./ingestOdds');

const KEY = process.env.ODDS_API_KEY;
const DRY = process.argv.includes('--dry-run');
const INPLAY = process.argv.includes('--inplay');

const REGIONS = process.env.ODDS_API_REGIONS || 'uk';
const REQUESTED_MARKETS = INPLAY
  ? (process.env.ODDS_API_MARKETS_INPLAY || 'h2h')
  : (process.env.ODDS_API_MARKETS_PREMATCH || 'h2h,totals');
// Only markets the bulk endpoint accepts. One it refuses 422s every league
// (11-17 Dec 2026: btts), so a bad variable must degrade, never blank the feed.
const { markets: MARKETS, dropped: DROPPED_MARKETS } =
  require('./lib/oddsApi').bulkMarkets(REQUESTED_MARKETS);
// Per-match markets (BTTS, draw no bet, double chance, corners, cards). Set
// ODDS_API_EVENTS=off to stop them; ODDS_API_EVENT_SHARE is the most of the
// day's ceiling they may take, so the h2h/totals sweep is never starved.
const EVENTS_ON = !INPLAY && process.env.ODDS_API_EVENTS !== 'off';
const EVENT_MARKETS = eventMarkets(process.env.ODDS_API_MARKETS_EVENT);
const EVENT_SHARE = Math.min(1, Math.max(0, parseFloat(process.env.ODDS_API_EVENT_SHARE || '0.75')));
const EVENTS_PER_RUN = parseInt(process.env.ODDS_API_EVENTS_PER_RUN || '12', 10);
const RESERVE = parseInt(process.env.ODDS_API_RESERVE || '1000', 10);
// Monthly pool (not daily) — the pacer divides it across the month's football.
// Defaults to the 20K plan: a missing variable then under-spends a bigger
// plan instead of overspending a smaller one.
const ALLOWANCE = parseInt(process.env.ODDS_API_MONTHLY_CREDITS || '20000', 10);
// THE PINNACLE TRIAL (owner, 26 Dec 2026). For one week, buy Pinnacle in the
// same sweep as the UK books and save it to `pinnacle_trial` ONLY, to see
// whether it keeps up with the exchanges better than the price we grade
// against. Costs the same again as the sweep. Ends itself;
// ODDS_API_PINNACLE_TRIAL=off ends it early.
const TRIAL_ENDS = '2027-01-03T00:00:00Z';
const TRIAL_ON = !INPLAY && process.env.ODDS_API_PINNACLE_TRIAL !== 'off' && Date.now() < Date.parse(TRIAL_ENDS);
const INCLUDE_CUPS = process.env.ODDS_API_INCLUDE_CUPS !== 'false';
// Kickoff horizon for the pre-match sweep — no point pulling next month's games.
const HORIZON_HOURS = parseFloat(process.env.ODDS_API_HORIZON_HOURS || '72');
const MATCH_WINDOW_MIN = 90;   // fixture-matching tolerance on kickoff time

/** Persisted quota so the guard survives process restarts. */
async function loadQuota(supabase) {
  const { data } = await supabase
    .from('engine_state').select('value').eq('key', 'odds_api_quota').maybeSingle();
  try { return data?.value ? JSON.parse(data.value) : {}; } catch { return {}; }
}
/** sportKey → ISO time of its last successful poll. */
async function loadPolls(supabase) {
  const { data } = await supabase
    .from('engine_state').select('value').eq('key', 'odds_api_polls').maybeSingle();
  try { return data?.value ? JSON.parse(data.value) : {}; } catch { return {}; }
}
async function savePolls(supabase, polls) {
  const { error } = await supabase.from('engine_state')
    .upsert({ key: 'odds_api_polls', value: JSON.stringify(polls), updated_at: new Date().toISOString() },
            { onConflict: 'key' });
  // Non-fatal, but loud: a lost clock means the next run re-polls everything due.
  if (error) console.log(`[oddsApi] warn: poll clock not saved (${error.message})`);
}
async function loadState(supabase, key) {
  const { data } = await supabase.from('engine_state').select('value').eq('key', key).maybeSingle();
  try { return data?.value ? JSON.parse(data.value) : {}; } catch { return {}; }
}
async function saveState(supabase, key, value) {
  const { error } = await supabase.from('engine_state')
    .upsert({ key, value: JSON.stringify(value), updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) console.log(`[oddsApi] warn: ${key} not saved (${error.message})`);
}
async function saveQuota(supabase, q) {
  await supabase.from('engine_state')
    .upsert({ key: 'odds_api_quota', value: JSON.stringify(q), updated_at: new Date().toISOString() },
            { onConflict: 'key' });
}

/** Our fixtures, indexed for matching against Odds API events. */
//
// BOUNDED TO THE SWEEP'S OWN WINDOW, AND PAGED. This read every scheduled
// match with no window and no paging, and `matches` holds ~5,000 of them
// against PostgREST's 1,000-row cap — so the index was a silently truncated,
// arbitrarily ordered quarter of the schedule and most events fell to
// "unmatched". Only fixtures the sweep can price are needed: kickoff from a
// little before now to the horizon.
async function loadFixtureIndex(supabase) {
  const statuses = INPLAY ? ['live'] : ['scheduled'];
  const from = new Date(Date.now() - MATCH_WINDOW_MIN * 60_000).toISOString();
  const to = new Date(Date.now() + (HORIZON_HOURS * 60 + MATCH_WINDOW_MIN) * 60_000).toISOString();
  const data = await pageAll(() => supabase
    .from('matches')
    .select(`id, kickoff_at, status,
             league:leagues ( name, country ),
             home_team:teams!matches_home_team_id_fkey ( name ),
             away_team:teams!matches_away_team_id_fkey ( name )`)
    .in('status', statuses)
    .gte('kickoff_at', from)
    .lte('kickoff_at', to), 'id', 'oddsApi[matches]');
  const idx = new Map();
  // league `name|country` → its fixtures, for the same-league fallback in resolveMatch.
  const byLeague = new Map();
  // Soonest upcoming kickoff per league (`name|country`), for the scheduler.
  // Live fixtures are kept separately: in-play mode polls a league because a
  // game in it is under way, not because one is about to start.
  const soonestByLeague = new Map();
  const liveLeagues = new Set();
  const nowMs = Date.now();
  for (const m of data ?? []) {
    const lk = m.league ? `${m.league.name}|${m.league.country}` : null;
    const ko = new Date(m.kickoff_at).getTime();
    if (lk && Number.isFinite(ko)) {
      if (m.status === 'live') liveLeagues.add(lk);
      else if (ko > nowMs && ko < (soonestByLeague.get(lk) ?? Infinity)) soonestByLeague.set(lk, ko);
    }
    const h = clubKey(m.home_team?.name);
    const a = clubKey(m.away_team?.name);
    if (!h || !a) continue;
    const list = idx.get(`${h}|${a}`) ?? [];
    list.push({ id: m.id, ko: new Date(m.kickoff_at).getTime() });
    idx.set(`${h}|${a}`, list);
    if (lk) {
      const ll = byLeague.get(lk) ?? [];
      ll.push({ id: m.id, ko: new Date(m.kickoff_at).getTime(), h, a });
      byLeague.set(lk, ll);
    }
  }
  return { idx, soonestByLeague, liveLeagues, byLeague };
}

/**
 * Count "league-days" — the real cost driver, since one request covers a whole
 * league. Returns { today, elapsed, total } for the current UTC month:
 *   today   — tracked leagues with a fixture today (what this run may spend on)
 *   elapsed — league-days already played this month (pacing denominator)
 *   total   — league-days across the whole month (forecast; scheduled + played)
 * Falls back to safe defaults if the fixture calendar is thin.
 */
async function countLeagueDays(supabase) {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const { data, error } = await supabase
    .from('matches')
    .select('kickoff_at, league_id')
    .gte('kickoff_at', monthStart.toISOString())
    .lt('kickoff_at', monthEnd.toISOString());
  if (error) {
    console.log(`[oddsApi] league-day count failed (${error.message}) — using defaults`);
    return { today: 1, elapsed: null, total: null };
  }
  const todayKey = now.toISOString().slice(0, 10);
  const all = new Set(), past = new Set(), todaySet = new Set();
  for (const m of data ?? []) {
    if (!m.league_id || !m.kickoff_at) continue;
    const day = String(m.kickoff_at).slice(0, 10);
    const key = `${m.league_id}|${day}`;
    all.add(key);
    if (day < todayKey) past.add(key);
    if (day === todayKey) todaySet.add(m.league_id);
  }
  return {
    today: Math.max(1, todaySet.size),
    elapsed: past.size,
    total: Math.max(all.size, past.size + todaySet.size) || null,
  };
}

/**
 * THE ODDS API SPELLS ENGLISH CLUBS IN FULL AND OUR FEED DOES NOT (11 Dec 2026).
 * `teams` carries API-Football's short names (Derby, Preston, Leicester,
 * Sheffield Utd) and The Odds API sends Derby County, Preston North End,
 * Leicester City, Sheffield United. The exact key join could never meet them,
 * so measured over the 2 days to 11 Dec, 16 of 28 Championship and League One
 * fixtures carried NO price from Sky Bet, Paddy Power, Betfred, Betano UK,
 * Coral, Ladbrokes or Betway — every UK book this subscription exists to buy.
 *
 * This is a FALLBACK, never a looser key: it runs only when the exact join
 * misses, strips a closed list of club-name tails from the END of each key, and
 * joins only when exactly ONE fixture in the window has both sides agree. So
 * Bristol City and Bristol Rovers can still never merge on a shared kickoff:
 * two candidates is a refusal, the same "silence is the intended failure"
 * ruling the browser's in-play matcher makes. lib/teamNames refuses to drop
 * these words for the corpus (Oxford City vs Oxford United); that rule is
 * about merging two CLUBS, and nothing here merges a club, it only lets one
 * fixture be found under two spellings of the same pair.
 */
const CLUB_TAILS = ['northend', 'wanderers', 'athletic', 'hotspur', 'argyle',
  'albion', 'county', 'rovers', 'united', 'city', 'town', 'utd'];

function looseKey(key) {
  let k = String(key ?? '');
  for (let changed = true; changed;) {
    changed = false;
    for (const t of CLUB_TAILS) {
      if (k.length > t.length + 3 && k.endsWith(t)) { k = k.slice(0, -t.length); changed = true; }
    }
  }
  return k;
}

function nearest(cands, ko) {
  let best = null;
  for (const c of cands ?? []) {
    const gap = Math.abs(c.ko - ko);
    if (gap <= MATCH_WINDOW_MIN * 60_000 && (!best || gap < best.gap)) best = { ...c, gap };
  }
  return best;
}

/** Resolve an Odds API event to one of our match ids (names + kickoff proximity). */
function resolveMatch(idx, event, league = null) {
  const h = clubKey(event.home_team), a = clubKey(event.away_team);
  const ko = new Date(event.commence_time).getTime();
  const exact = nearest(idx.get(`${h}|${a}`), ko);
  if (exact) return exact.id;
  const lh = looseKey(h), la = looseKey(a);
  if (!lh || !la) return null;
  const found = new Set();
  for (const [key, cands] of idx) {
    const [kh, ka] = key.split('|');
    if (looseKey(kh) !== lh || looseKey(ka) !== la) continue;
    const hit = nearest(cands, ko);
    if (hit) found.add(hit.id);
  }
  if (found.size === 1) return [...found][0];
  if (found.size > 1) return null;
  return leagueSlotMatch(league, event, h, a, ko);
}

/** Bigram overlap of two keys, 0..1. */
function dice(x, y) {
  if (!x || !y) return 0;
  if (x === y) return 1;
  const grams = k => { const m = new Map(); for (let i = 0; i < k.length - 1; i++) { const g = k.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); } return m; };
  const gx = grams(x), gy = grams(y);
  let both = 0;
  for (const [g, n] of gx) both += Math.min(n, gy.get(g) ?? 0);
  const total = Math.max(1, x.length - 1) + Math.max(1, y.length - 1);
  return (2 * both) / total;
}

/** Same club, by any of the spellings we can tell apart without a table. */
function sameClub(x, y) {
  if (!x || !y) return false;
  if (x === y || looseKey(x) === looseKey(y)) return true;
  if (dice(x, y) >= 0.7) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return s.length >= 5 && l.startsWith(s);
}

/**
 * THE SAME-LEAGUE FALLBACK (17 Dec 2026). The feed and API-Football spell
 * clubs differently often enough (Brighton and Hove Albion / Brighton, Red
 * Star Belgrade / FK Crvena Zvezda, Hearts / Heart Of Midlothian) that 37 of
 * 122 events in one sweep went unmatched and were paid for and thrown away.
 *
 * Inside ONE league, within the kickoff window, a club cannot be in two
 * fixtures. So if exactly one of that league's fixtures in the window has
 * the same club on the same side for either team, it is this event. Both
 * sides are tested in their own orientation, and two candidates is a refusal.
 */
function leagueSlotMatch(league, event, h, a, ko) {
  if (!league?.length) return null;
  const hits = new Set();
  for (const f of league) {
    if (Math.abs(f.ko - ko) > MATCH_WINDOW_MIN * 60_000) continue;
    if (sameClub(f.h, h) || sameClub(f.a, a)) hits.add(f.id);
  }
  return hits.size === 1 ? [...hits][0] : null;
}

async function main() {
  if (!KEY) { console.log('[oddsApi] ODDS_API_KEY not set — skipping'); return; }
  const supabase = getClient();
  const quota = await loadQuota(supabase);
  if (DROPPED_MARKETS.length) {
    console.log(`::warning::[oddsApi] the bulk odds endpoint does not offer ${DROPPED_MARKETS.join(', ')} — ` +
                `left out so the other markets still load (requested: ${REQUESTED_MARKETS})`);
  }
  if (!MARKETS) { console.log('::error::[oddsApi] no requestable markets left — skipping'); process.exitCode = 2; return; }
  const cost = requestCost(REGIONS, MARKETS);
  console.log(`[oddsApi] mode=${INPLAY ? 'inplay' : 'prematch'} regions=${REGIONS} ` +
              `markets=${MARKETS} cost/req=${cost} remaining=${quota.remaining ?? 'unknown'}`);

  if (!canSpend({ remaining: quota.remaining, cost, reserve: RESERVE })) {
    // NOT the pacer: the ACCOUNT is down to its reserve, so the feed has
    // stopped until the plan renews or is raised. Exit non-zero so the health
    // report names it, rather than a green step over a dead feed — which is
    // exactly how this feed went silent on 10 Oct.
    console.log(`[oddsApi] GUARD: ${quota.remaining} credits left (reserve ${RESERVE}) — stopping`);
    console.log('::error::The Odds API account is at its credit reserve; no UK book prices until it renews or the plan is raised.');
    process.exitCode = 2;
    return;
  }

  // ── Monthly pacing ────────────────────────────────────────────────────────
  // The pool is MONTHLY, so spend is paced against how much football is left in
  // the month (league-days), not against calendar time. countLeagueDays() reads
  // the real fixture calendar; the plan then caps this run's spend.
  const cal = await countLeagueDays(supabase);
  const used = quota.remaining != null ? (ALLOWANCE - quota.remaining) : (quota.used ?? 0);
  const plan = planDailySpend({
    allowance: ALLOWANCE, used, reserve: RESERVE, now: new Date(),
    leagueDaysToday: cal.today, leagueDaysElapsed: cal.elapsed, leagueDaysTotal: cal.total,
    regions: REGIONS, marketsPrematch: MARKETS, marketsInplay: MARKETS,
    // Only bites when credits would go unspent: at a normal pace the
    // per-league-day share is ~33 polls. At the default 48 it held Boxing Day
    // 2026 to 864 credits with 13,591 left and five days to spend them.
    maxPrematchPolls: 96,
  });
  console.log(`[oddsApi] pace=${plan.pace} throttle=${plan.throttle} ` +
              `progress=${(plan.progress * 100).toFixed(0)}% drift=${plan.drift} ` +
              `league-days today=${cal.today} month=${cal.total} ` +
              `→ ${plan.creditsPerLeagueDay} credits/league-day`);
  if (plan.exhausted) {
    console.log('[oddsApi] monthly pool exhausted — stopping');
    console.log('::error::The Odds API monthly pool (ODDS_API_MONTHLY_CREDITS) is spent; no UK book prices until next month or the variable is raised.');
    process.exitCode = 2;
    return;
  }
  // THE DAY'S CEILING, NOT THIS RUN'S. `plan.prematchCost` is polls x cost x
  // league-days — a DAY's allocation. This used to read `plan.prematchPolls`
  // as a per-run league cap, so every tick was free to spend the whole day's
  // budget again: 6,912 credits/day at a 15-minute cadence against an intended
  // 2,880, or 207,360 a month against a 100,000 allowance. See dailyLedger().
  const dailyCeiling = INPLAY ? plan.inplayCredits : plan.prematchCost;
  console.log(`[oddsApi] day ceiling: ${dailyCeiling} credit(s)`);

  // FREE catalogue call → resolve sport keys (a renamed key warns, never silently drops)
  const cat = await httpGetJson(`/v4/sports/?apiKey=${KEY}`);
  const { map, unmatched, unavailable, renamed, collisions } =
    mapSportKeys(cat.json, { includeCups: INCLUDE_CUPS });
  // Four different silences, named. `0 league(s) resolved` was the whole of
  // what this said while the matcher was broken, and it read like a quiet
  // catalogue rather than a table that could never match anything.
  if (unmatched.length) console.log(`[oddsApi] EXPECTED a sport key and did not find one: ${unmatched.join(', ')}`);
  if (unavailable.length) console.log(`[oddsApi] not offered by the feed at all: ${unavailable.join(', ')}`);
  for (const r of renamed) console.log(`[oddsApi] RENAMED — ${r}`);
  for (const c of collisions) console.log(`[oddsApi] COLLISION — ${c}`);
  const leagues = Object.entries(map);
  console.log(`[oddsApi] ${leagues.length} league(s) resolved`);
  if (!leagues.length) {
    console.log('[oddsApi] nothing resolved — the table and the catalogue disagree; ' +
                'run scripts/oddsApiCatalogue.js before touching lib/oddsApi.js');
  }

  const { idx, soonestByLeague, liveLeagues, byLeague } = await loadFixtureIndex(supabase);
  const nowMs = Date.now();

  // ── WHICH LEAGUES THIS RUN ASKS ABOUT ─────────────────────────────────────
  // Only leagues with a fixture inside the horizon, each on an interval set by
  // its soonest kickoff, soonest first. See lib/oddsApiSchedule.
  const byCorpus = leagueKeyIndex(trackedLeagues());
  const polls = await loadPolls(supabase);
  let due;
  if (INPLAY) {
    due = leagues
      .filter(([ck]) => liveLeagues.has(byCorpus.get(ck)))
      .map(([corpusKey, sportKey]) => ({ corpusKey, sportKey, hours: 0, tier: 'live' }));
    console.log(`[oddsApi] ${due.length} league(s) with a game under way`);
  } else {
    const soonest = new Map();
    for (const [ck] of leagues) {
      const ko = soonestByLeague.get(byCorpus.get(ck));
      if (ko != null) soonest.set(ck, ko);
    }
    const plan = planPolls({ leagues, soonest, lastPolled: polls, now: nowMs });
    due = plan.due;
    console.log(`[oddsApi] schedule: ${due.length} due, ${plan.waiting} polled recently, ` +
                `${plan.idle} with nothing inside ${HORIZON_HOURS}h`);
  }
  const horizonMs = nowMs + HORIZON_HOURS * 3_600_000;

  const catQuota = quotaFromHeaders(cat.headers);
  let remaining = catQuota.remaining ?? quota.remaining ?? null;

  // The daily ledger is anchored on the API's own counter, read from the FREE
  // catalogue call above, so it is correct across restarts and concurrent runs.
  let usedNow = catQuota.used ?? quota.used ?? null;
  const today = new Date().toISOString().slice(0, 10);
  const ledger = dailyLedger({
    storedDay: quota.day, storedUsedAtDayStart: quota.usedAtDayStart, usedNow, today,
  });
  let spentToday = ledger.spentToday;
  console.log(`[oddsApi] spent today: ${spentToday ?? 'unknown'} of ${dailyCeiling} credit(s)`);

  const rows = [];
  const limitRows = [];
  const trialRows = [];
  const seenEvents = [];
  const unmatchedNames = [];
  let matched = 0, unmatchedEv = 0, polled = 0, skippedGuard = 0, stoppedOnDaily = false;

  /** Move every running total on by one sweep-sized request. */
  const charge = (headers, label) => {
    const q = quotaFromHeaders(headers);
    if (q.remaining != null) remaining = q.remaining;
    if (q.lastCost != null && q.lastCost > cost) {
      console.log(`::warning::${label} cost ${q.lastCost} credit(s), expected at most ${cost}`);
    }
    // Prefer the counter; fall back to our own arithmetic so a response with no
    // headers still advances the ledger rather than reading as a free request.
    if (q.used != null) usedNow = q.used;
    else if (usedNow != null) usedNow += cost;
    if (spentToday != null) {
      spentToday = ledger.usedAtDayStart != null && usedNow != null
        ? Math.max(0, usedNow - ledger.usedAtDayStart)
        : spentToday + cost;
    }
  };

  for (const { corpusKey, sportKey } of due) {
    // One poll per league per run at most; the schedule spaces them, the day
    // ceiling caps them.
    if (!withinDailyBudget({ spentToday, cost, ceiling: dailyCeiling })) {
      stoppedOnDaily = true;
      break;
    }
    if (!canSpend({ remaining, cost, reserve: RESERVE })) { skippedGuard++; continue; }
    let res;
    try {
      res = await httpGetJson(
        `/v4/sports/${sportKey}/odds/?apiKey=${KEY}&regions=${REGIONS}` +
        // The stake available on each exchange price, for the paper test.
        `&markets=${MARKETS}&oddsFormat=decimal&includeBetLimits=true`);
    } catch (e) {
      console.log(`  warn ${corpusKey}: ${e.message}`);
      // A 422 on markets or regions fails EVERY league identically, so it is a
      // configuration fault, not one league's bad luck: say so loudly and stop.
      if (/quota|401|422/i.test(e.message)) {
        console.log(`::error::The Odds API refused the sweep: ${e.message}`);
        process.exitCode = 2;
        break;
      }
      continue;
    }
    polled++;
    polls[sportKey] = new Date().toISOString();
    charge(res.headers, corpusKey);

    for (const ev of res.json ?? []) {
      const ko = new Date(ev.commence_time).getTime();
      if (!INPLAY && (ko < nowMs || ko > horizonMs)) continue;
      const matchId = resolveMatch(idx, ev, byLeague.get(byCorpus.get(corpusKey)));
      if (!matchId) {
        unmatchedEv++;
        if (unmatchedNames.length < 20) unmatchedNames.push(`${ev.home_team} v ${ev.away_team} (${sportKey})`);
        continue;
      }
      matched++;
      seenEvents.push({ id: ev.id, sportKey, commence: ev.commence_time, matchId });
      for (const r of parseEvent(ev)) rows.push({ ...r, match_id: matchId });
      for (const r of parseExchangeLimits(ev)) limitRows.push({ ...r, match_id: matchId });
    }

    // The trial goes last and never stops the sweep: any failure is a missing
    // reading, not a missing board.
    if (TRIAL_ON && withinDailyBudget({ spentToday, cost, ceiling: dailyCeiling })
        && canSpend({ remaining, cost, reserve: RESERVE })) {
      try {
        const t = await httpGetJson(`/v4/sports/${sportKey}/odds/?apiKey=${KEY}&bookmakers=pinnacle` +
          `&markets=${MARKETS}&oddsFormat=decimal`);
        charge(t.headers, `${corpusKey} pinnacle trial`);
        const ids = new Map(seenEvents.map(e => [e.id, e.matchId]));
        for (const ev of t.json ?? []) if (ids.has(ev.id)) trialRows.push(...parseTrial(ev, ids.get(ev.id)));
      } catch (e) {
        console.log(`  warn ${corpusKey} pinnacle trial: ${e.message}`);
      }
    }
  }

  if (unmatchedNames.length) console.log(`[oddsApi] unmatched (first ${unmatchedNames.length}): ${unmatchedNames.join('; ')}`);

  // ── PER-MATCH MARKETS ─────────────────────────────────────────────────────
  // After the sweep, so h2h/totals always get first call on the day's credits.
  let extraRows = [];
  if (EVENTS_ON) {
    const evState = await loadState(supabase, 'odds_api_events');
    const known = new Map(Object.entries(evState.events ?? {}));
    for (const e of seenEvents) known.set(e.id, e);
    const live = [...known.values()].filter(e => Date.parse(e.commence ?? '') > nowMs);
    const evPolls = prunePolls(evState.polls, new Set(live.map(e => e.id)));
    const evDay = evState.day === today ? evState : { day: today, spent: 0 };
    const evCeiling = Math.floor(dailyCeiling * EVENT_SHARE);
    const plan = planEventPolls({ events: live, lastPolled: evPolls, now: nowMs });
    const worst = requestCost(REGIONS, EVENT_MARKETS);
    let asked = 0, evSpent = 0, evRows = 0;
    for (const ev of plan) {
      if (asked >= EVENTS_PER_RUN) break;
      if ((evDay.spent ?? 0) + evSpent + worst > evCeiling) break;
      if (!withinDailyBudget({ spentToday, cost: worst, ceiling: dailyCeiling })) break;
      if (!canSpend({ remaining, cost: worst, reserve: RESERVE })) break;
      let res;
      try {
        res = await httpGetJson(`/v4/sports/${ev.sportKey}/events/${ev.id}/odds/?apiKey=${KEY}` +
          `&regions=${REGIONS}&markets=${EVENT_MARKETS}&oddsFormat=decimal&includeBetLimits=true`);
      } catch (e) {
        console.log(`  warn event ${ev.id}: ${e.message}`);
        if (/quota|401|422/i.test(e.message)) {
          console.log(`::error::The Odds API refused the per-match request: ${e.message}`);
          process.exitCode = 2;
          break;
        }
        if (/404/.test(e.message)) evPolls[ev.id] = new Date().toISOString();   // event gone: do not ask again
        continue;
      }
      asked++;
      evPolls[ev.id] = new Date().toISOString();
      const q = quotaFromHeaders(res.headers);
      const spent = q.lastCost ?? eventCost(res.json, REGIONS);
      evSpent += spent;
      if (q.remaining != null) remaining = q.remaining;
      if (q.used != null) usedNow = q.used; else if (usedNow != null) usedNow += spent;
      if (spentToday != null) spentToday += spent;
      const { odds, extra } = parseEventMarkets(res.json);
      for (const r of odds) rows.push({ ...r, match_id: ev.matchId, fetched_at: new Date().toISOString() });
      for (const r of extra) extraRows.push({ ...r, match_id: ev.matchId });
      for (const r of parseExchangeLimits(res.json)) limitRows.push({ ...r, match_id: ev.matchId });
      evRows += odds.length + extra.length;
    }
    console.log(`[oddsApi] per-match: ${plan.length} due, ${asked} asked, ${evSpent} credit(s) ` +
                `(${(evDay.spent ?? 0) + evSpent}/${evCeiling} today), ${evRows} quote(s)`);
    if (!DRY) {
      const keep = Object.fromEntries(live.map(e => [e.id, e]));
      await saveState(supabase, 'odds_api_events',
        { events: keep, polls: evPolls, day: today, spent: (evDay.spent ?? 0) + evSpent });
    }
  }

  if (stoppedOnDaily) {
    console.log(`[oddsApi] DAY BUDGET REACHED: ${spentToday}/${dailyCeiling} credits spent ` +
                `today — ${due.length - polled} due league(s) not polled this run. ` +
                'This is the pacer working, not a fault.');
  }
  console.log(`[oddsApi] polled=${polled} skipped_guard=${skippedGuard} ` +
              `events_matched=${matched} unmatched=${unmatchedEv} rows=${rows.length} ` +
              `spent_today=${spentToday ?? 'unknown'}/${dailyCeiling} ` +
              `remaining=${remaining ?? 'unknown'}`);

  if (!DRY && polled) await savePolls(supabase, polls);
  await saveQuota(supabase, {
    remaining, used: usedNow,
    day: ledger.day, usedAtDayStart: ledger.usedAtDayStart, spent_today: spentToday,
    checked_at: new Date().toISOString(),
  });

  if (DRY) {
    if (rows.length) console.log(JSON.stringify(rows.slice(0, 5), null, 2));
    if (extraRows.length) console.log(JSON.stringify(extraRows.slice(0, 5), null, 2));
    if (limitRows.length) console.log(JSON.stringify(limitRows.slice(0, 5), null, 2));
    return;
  }
  if (rows.length) await writeRows(supabase, rows);
  if (extraRows.length) await writeExtraRows(supabase, extraRows);
  await writeExchangeLimits(supabase, limitRows, rows);
  if (TRIAL_ON) await writeTrial(supabase, trialRows);
}

/**
 * `odds` is a price-CHANGE log: insert a quote only when it moved since the
 * last one stored for (match, book, market, line), and confirm every quote we
 * saw in `odds_latest` so a steady price still reads as fresh. Same rule and
 * same functions as the API-Football ingest; a feed that re-inserted every
 * poll would make each unchanged price look like a fresh move to everything
 * that reads the log as one (CLV, takeability, closing lines).
 */
async function writeRows(supabase, rows) {
  const keyOf = r => `${r.match_id}:${r.bookmaker}:${r.market}:${r.market_line ?? ''}`;
  const matchIds = [...new Set(rows.map(r => r.match_id))];
  const last = await prefetchLastOdds(supabase, matchIds);

  const byMatch = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!oddsHaveMoved(last.get(key), row)) continue;
    last.set(key, row);                  // a book listed twice in one sweep
    const { match_id, ...rest } = row;
    const list = byMatch.get(match_id) ?? [];
    list.push({ key, row: rest });
    byMatch.set(match_id, list);
  }

  let inserted = 0, failed = 0;
  for (const [matchId, entries] of byMatch) {
    const r = await insertOddsRows(supabase, matchId, entries,
      (row, err) => console.log(`  [error] odds insert (${row.bookmaker}): ${err.message}`));
    inserted += r.ok.length; failed += r.failed;
  }

  const confirmedAt = new Date().toISOString();
  const latest = new Map();
  for (const r of rows) {
    latest.set(keyOf(r), {
      match_id: r.match_id, bookmaker: r.bookmaker, market: r.market,
      market_line: r.market_line ?? null, home_odds: r.home_odds,
      draw_odds: r.draw_odds ?? null, away_odds: r.away_odds, confirmed_at: confirmedAt,
    });
  }
  const conf = await confirmLatest(supabase, [...latest.values()]);
  console.log(`[oddsApi] ${rows.length} quote(s): ${inserted} moved and stored, ` +
              `${rows.length - inserted - failed} unchanged, ${conf.written} confirmed fresh` +
              (failed ? `, ${failed} FAILED` : ''));
  if (failed) throw new Error(`oddsApi[insert]: ${failed} row(s) failed`);
}

/** Pinnacle's prices from one trial event, with the time the feed says they changed. */
function parseTrial(event, matchId) {
  const updated = new Map();
  for (const bm of event?.bookmakers ?? []) {
    if (bm.key !== 'pinnacle') continue;
    for (const mk of bm.markets ?? []) updated.set(mk.key, mk.last_update ?? bm.last_update ?? null);
  }
  return parseEvent(event).filter(r => r.bookmaker === 'pinnacle')
    .map(({ bookmaker, fetched_at, ...r }) => ({
      ...r, match_id: matchId, seen_at: fetched_at, feed_updated_at: updated.get(r.market) ?? null,
    }));
}

/** Append-only and best-effort: nothing reads `pinnacle_trial` but the comparison. */
async function writeTrial(supabase, trialRows) {
  if (!trialRows.length) return;
  const { error } = await supabase.from('pinnacle_trial').insert(trialRows);
  console.log(error ? `[oddsApi] warn: pinnacle_trial not saved (${error.message})`
    : `[oddsApi] pinnacle trial: ${trialRows.length} price(s) saved`);
}

/**
 * Stake available on each exchange price, for the paper test (migration 209).
 * Best-effort: it can never fail the odds run. Exchange quotes arriving with no
 * stake at all means the feed has stopped sending the field, so say so.
 */
async function writeExchangeLimits(supabase, limitRows, rows) {
  if (!limitRows.length) {
    if (rows.some(r => r.bookmaker === 'smarkets' || r.bookmaker === 'matchbook' || r.bookmaker === 'betfair_ex_uk')) {
      console.log('[oddsApi] warn: exchange prices came back with no stake available (bet_limit)');
    }
    return;
  }
  const latest = new Map(limitRows.map(r =>
    [`${r.match_id}|${r.bookmaker}|${r.market}|${r.market_line ?? ''}|${r.selection}`, r]));
  const all = [...latest.values()];
  for (let i = 0; i < all.length; i += 500) {
    const { error } = await supabase.from('exchange_limits')
      .upsert(all.slice(i, i + 500), { onConflict: 'match_id,bookmaker,market,market_line,selection' });
    if (error) { console.log(`[oddsApi] warn: exchange_limits not saved (${error.message})`); return; }
  }
  console.log(`[oddsApi] stake available saved for ${all.length} exchange price(s)`);
}

/**
 * Per-match extras into odds_extra / odds_extra_latest through the same RPC
 * the API-Football refresh uses, so both feeds share one change log.
 */
async function writeExtraRows(supabase, rows) {
  const byMatch = new Map();
  for (const { match_id, ...r } of rows) {
    const list = byMatch.get(match_id) ?? [];
    list.push(r);
    byMatch.set(match_id, list);
  }
  const at = new Date().toISOString();
  let written = 0, changed = 0, failed = 0;
  for (const [matchId, list] of byMatch) {
    const { data, error } = await supabase.rpc('ingest_fixture_odds_extra',
      { p_match_id: matchId, p_rows: list, p_fetched_at: at });
    if (error) { failed++; console.log(`  [error] odds_extra ${matchId}: ${error.message}`); continue; }
    written += data?.written ?? 0; changed += data?.changed ?? 0;
  }
  console.log(`[oddsApi] extras: ${rows.length} quote(s), ${changed} moved, ${written} confirmed fresh` +
              (failed ? `, ${failed} match(es) FAILED` : ''));
  if (failed) throw new Error(`oddsApi[extras]: ${failed} match(es) failed`);
}

if (require.main === module) {
  main().catch(err => { console.error('[oddsApi] FATAL:', err.message); process.exit(1); });
}

module.exports = { parseTrial, resolveMatch, leagueSlotMatch, sameClub, main };
