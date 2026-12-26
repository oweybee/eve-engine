'use strict';

/**
 * paperTradeExchange.js: log and settle the UK exchange price test.
 *
 * Writes `exchange_paper_trades` and NOTHING ELSE. It does not use
 * `paper_trades`: get_paper_model_public_cards() publishes every model found
 * there to the site, and price_was_takeable() does not accept an exchange.
 *
 *   1. LOG    first sighting of each PRIME or EDGE selection at an exchange
 *             price after commission. lib/exchangePaper.js decides.
 *   2. CHECK  on the next quote from the same exchange, was the price still there?
 *   3. SETTLE completed matches, against the independent close (Pinnacle left
 *             out, because Pinnacle picked the entry). A late close still lands.
 *
 * Read the result with: select * from exchange_paper_verdict;
 * Stop it with the repo variable EXCHANGE_PAPER=off. DRY_RUN=1 writes nothing.
 */

const { getClient } = require('./lib/supabaseClient');
const { pageAll, inChunks } = require('./lib/pagedRead');
const x = require('./lib/exchangePaper');

const DRY = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true';
const RESETTLE_DAYS = 7;
/** Kickoff moved this far: the bet we logged is not the match that was played. */
const RESCHEDULED_MS = 24 * 3_600_000;
const TABLE = 'exchange_paper_trades';

const lineKey = l => (l == null ? '' : String(Number(l)));
const quoteKey = r => `${r.match_id}|${r.bookmaker ?? r.exchange}|${r.market}|${lineKey(r.market_line)}`;

/** True when migration 209 has not been applied yet. */
const tableMissing = e => /42P01|PGRST205/.test(e?.code ?? '') || /exchange_paper_trades.*(does not exist|schema cache)/i.test(e?.message ?? '');

/** Longest a quote may go unconfirmed, by hours to kickoff (price_freshness_policy). */
function maxAgeMs(policy, hours) {
  const tier = [...policy].sort((a, b) => a.max_hours_to_ko - b.max_hours_to_ko)
    .find(p => hours < Number(p.max_hours_to_ko));
  const [h, m, s] = String(tier?.max_price_age ?? '').split(':').map(Number);
  const ms = ((h * 60 + m) * 60 + s) * 1000;
  return Number.isFinite(ms) ? ms : 15 * 60_000;
}

async function logEntries(sb, now = Date.now()) {
  const matches = await pageAll(() => sb.from('matches').select('id, kickoff_at')
    .eq('status', 'scheduled')
    .gt('kickoff_at', new Date(now + x.MIN_LEAD_MINUTES * 60_000).toISOString())
    .lt('kickoff_at', new Date(now + x.HORIZON_HOURS * 3_600_000).toISOString()), 'id', 'exchange[matches]');
  const tally = { fixtures: matches.length, hits: 0, frozen: 0, already: 0, inserted: 0 };
  if (!matches.length) return tally;

  const { data: policy, error: pErr } = await sb.from('price_freshness_policy').select('max_hours_to_ko, max_price_age');
  if (pErr) throw new Error(`price_freshness_policy: ${pErr.message}`);

  const kickoff = new Map(matches.map(m => [m.id, Date.parse(m.kickoff_at)]));
  const ids = [...kickoff.keys()];
  const byMatch = new Map();
  const quotes = await readByMatch(sb, 'odds_latest', ids,
    'match_id, bookmaker, market, market_line, home_odds, draw_odds, away_odds, confirmed_at, price_since',
    q => q.in('market', ['h2h', 'totals']));
  for (const q of quotes) {
    const age = now - Date.parse(q.confirmed_at);
    if (!(age <= maxAgeMs(policy, (kickoff.get(q.match_id) - now) / 3_600_000))) continue;
    if (!byMatch.has(q.match_id)) byMatch.set(q.match_id, []);
    byMatch.get(q.match_id).push(q);
  }

  const limits = await readByMatch(sb, 'exchange_limits', ids, '*');
  const existing = new Set((await readByMatch(sb, TABLE, ids, 'match_id, market, market_line, selection'))
    .map(r => `${r.match_id}|${r.market}|${lineKey(r.market_line)}|${r.selection}`));

  for (const [matchId, rows] of byMatch) {
    for (const h of x.evaluateFixture(rows)) {
      tally.hits++;
      if (existing.has(`${matchId}|${h.market}|${lineKey(h.market_line)}|${h.selection}`)) { tally.already++; continue; }
      if (await isFrozen(sb, h.anchor_row) || await isFrozen(sb, h.exchange_row)) { tally.frozen++; continue; }
      const { exchange_row, anchor_row, ...hit } = h;
      const entry = {
        ...hit, match_id: matchId, test_version: x.TEST_VERSION,
        kickoff_at: new Date(kickoff.get(matchId)).toISOString(),
        stake_available: x.stakeFor(h, limits.filter(l => l.match_id === matchId)),
      };
      if (DRY) { console.log(`[exchange] would log ${JSON.stringify(entry)}`); continue; }
      const { data, error } = await sb.from(TABLE)
        .upsert(entry, { onConflict: 'test_version,match_id,market,market_line,selection', ignoreDuplicates: true })
        .select('id');
      if (error) { console.warn(`[exchange] insert ${matchId}: ${error.message}`); continue; }
      if (data?.length) tally.inserted++;
    }
  }
  return tally;
}

/** Every row of `table` for these matches, ordered so paging is stable. */
async function readByMatch(sb, table, ids, columns, narrow = q => q) {
  const out = [];
  const PAGE = 1000;
  for (let i = 0; i < ids.length; i += 60) {
    for (let from = 0; ; from += PAGE) {
      let q = narrow(sb.from(table).select(columns).in('match_id', ids.slice(i, i + 60)))
        .order('match_id').order('market').order('market_line');
      q = table === TABLE ? q.order('selection') : q.order('bookmaker');
      if (table === 'exchange_limits') q = q.order('selection');
      const { data, error } = await q.range(from, from + PAGE - 1);
      if (error) throw Object.assign(new Error(`${table}: ${error.message}`), { code: error.code });
      out.push(...(data ?? []));
      if ((data ?? []).length < PAGE) break;
    }
  }
  return out;
}

/** The board's own stale-quote test. An error counts as frozen: no entry. */
async function isFrozen(sb, row) {
  const { data, error } = await sb.rpc('odds_latest_is_frozen', {
    p_match: row.match_id, p_book: row.bookmaker, p_market: row.market,
    p_line: row.market_line, p_since: row.price_since,
  });
  if (error) { console.warn(`[exchange] frozen check: ${error.message}`); return true; }
  return data === true;
}

async function checkHeld(sb, now = Date.now()) {
  const open = await pageAll(() => sb.from(TABLE)
    .select('id, match_id, exchange, market, market_line, selection, price_gross, quoted_at')
    .is('held_next_check', null).gt('kickoff_at', new Date(now).toISOString()), 'id', 'exchange[held]');
  if (!open.length) return 0;
  const quotes = new Map((await readByMatch(sb, 'odds_latest', [...new Set(open.map(r => r.match_id))],
    'match_id, bookmaker, market, market_line, home_odds, draw_odds, away_odds, confirmed_at',
    q => q.in('bookmaker', x.EXCHANGES))).map(q => [quoteKey(q), q]));
  let n = 0;
  for (const e of open) {
    const held = x.heldOnNextCheck(e, quotes.get(quoteKey(e)));
    if (held === null) continue;
    if (!DRY) {
      const { error } = await sb.from(TABLE).update({ held_next_check: held }).eq('id', e.id);
      if (error) { console.warn(`[exchange] held ${e.id}: ${error.message}`); continue; }
    }
    n++;
  }
  return n;
}

async function settleEntries(sb, now = Date.now()) {
  const since = new Date(now - RESETTLE_DAYS * 86_400_000).toISOString();
  const open = await pageAll(() => sb.from(TABLE)
    .select('id, match_id, kickoff_at, market, market_line, selection, price_net, result')
    .lt('kickoff_at', new Date(now).toISOString())
    .or(`result.eq.pending,and(no_vig_clv.is.null,result.neq.void,settled_at.gte.${since})`), 'id', 'exchange[open]');
  if (!open.length) return { open: 0, settled: 0, voided: 0 };

  const ids = [...new Set(open.map(r => r.match_id))];
  const matches = new Map((await inChunks(ids, 'id', 'exchange[results]', chunk => sb.from('matches')
    .select('id, status, kickoff_at, goals_home, goals_away').in('id', chunk))).map(m => [m.id, m]));
  const closes = new Map((await inChunks(ids, 'id', 'exchange[closes]', chunk => sb.from('closing_lines_independent_valid')
    .select('id, match_id, market, market_line, selection, no_vig_odds')
    .in('market', ['h2h', 'totals']).in('match_id', chunk)))
    .map(c => [`${c.match_id}|${c.market}|${lineKey(c.market_line)}|${c.selection}`, c.no_vig_odds]));

  let settled = 0, voided = 0;
  for (const e of open) {
    const m = matches.get(e.match_id);
    if (!m) continue;
    let patch;
    if (Math.abs(Date.parse(m.kickoff_at) - Date.parse(e.kickoff_at)) > RESCHEDULED_MS) {
      patch = { result: 'void', pl_units: 0, no_vig_clv: null };
      voided++;
    } else {
      if (m.status !== 'completed') continue;
      const r = x.settle(e, m.goals_home, m.goals_away);
      if (!r) continue;
      const close = closes.get(`${e.match_id}|${e.market}|${lineKey(e.market_line)}|${e.selection}`) ?? null;
      if (e.result !== 'pending' && close === null) continue;   // still waiting for the close
      patch = { ...r, close_no_vig_odds: close, no_vig_clv: x.noVigClv(e.price_net, close) };
      settled++;
    }
    if (DRY) continue;
    // settled_at is stamped once, so the wait for a late close is bounded.
    if (e.result === 'pending') patch.settled_at = new Date(now).toISOString();
    const { error } = await sb.from(TABLE).update(patch).eq('id', e.id);
    if (error) console.warn(`[exchange] settle ${e.id}: ${error.message}`);
  }
  return { open: open.length, settled, voided };
}

async function main() {
  if (process.env.EXCHANGE_PAPER === 'off') { console.log('[exchange] off (EXCHANGE_PAPER=off)'); return; }
  const sb = getClient();
  try {
    console.log(`[exchange] held checks: ${await checkHeld(sb)}`);
    console.log(`[exchange] logged: ${JSON.stringify(await logEntries(sb))}`);
    console.log(`[exchange] settled: ${JSON.stringify(await settleEntries(sb))}`);
  } catch (e) {
    // The code can reach main before the owner applies the migration. That is
    // "not started", and must not mark every engine run as degraded.
    if (!tableMissing(e)) throw e;
    console.log('[exchange] not started: migration 209 has not been applied');
  }
}

if (require.main === module) {
  main().catch(e => { console.error(`[exchange] ${e.message}`); process.exit(1); });
}

module.exports = { logEntries, checkHeld, settleEntries, maxAgeMs, tableMissing };
