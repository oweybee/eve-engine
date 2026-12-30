'use strict';

/**
 * postInplayFlags — posts the /in-play tracker's flags to the Plus-only
 * #in-play Discord channel as they appear. See lib/inplayFlags for the rules.
 *
 * ── IT POLLS ITSELF ─────────────────────────────────────────────────────────
 *
 * GitHub's cron is a request, not a promise: engine.yml asks for every 15
 * minutes and gets a median of 34. So one run stays alive for LOOP_MIN minutes
 * taking a pass every POLL_SEC seconds, and the cron only has to make sure a
 * run exists. A pass first asks the cheap gate (/api/inplay/live, one count,
 * no upstream call) and stops the run when nothing is in play.
 *
 * ── ONE POST PER FLAG, EVEN ACROSS CRASHES ──────────────────────────────────
 *
 * The ledger row is CLAIMED before the post goes out (primary key on match +
 * flag). A well-formed 4xx from Discord proves nothing was sent, so the claim
 * is released; a timeout proves nothing either way, so it stands. One withheld
 * post beats one duplicate, the same contract postToDiscord keeps.
 *
 * ── HOW IT ENDED ────────────────────────────────────────────────────────────
 *
 * Two versions, compared on X from 30 Dec 2026 (owner). They take turns by UK
 * date (nightVariant): match cards as replies under our own flag posts, up to
 * X_INPLAY_RESULTS_CAP a day, or one "What happened next" picture late in the
 * evening. Discord always gets the picture and never the match cards: 18 cards
 * in one night was a flood. Neither ever chooses by result.
 * The final goals come straight from API-Football, one call for
 * up to 20 matches, because match_events lands hours after the whistle. Its
 * ledger rows live in inplay_flag_x_posts, NOT inplay_flag_posts: every row in
 * the latter is graded as a flag by v_inplay_flag_outcomes and would be listed
 * in the public next-day recap.
 *
 * Env:
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *   DISCORD_WEBHOOK_INPLAY       the #in-play channel's webhook (secret)
 *   DISCORD_POSTING_ENABLED      must be exactly '1', the shared kill switch
 *   INPLAY_FLAGS_LOOP_MIN        how long one run lives (default 25)
 *   INPLAY_FLAGS_POLL_SEC        seconds between passes (default 180)
 *   INPLAY_FLAGS_CARD            '0' posts text only (default: 4:5 image card)
 *   X_INPLAY_ENABLED             '1' also posts the alert flags to X (own switch)
 *   X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_TOKEN_SECRET
 *   X_INPLAY_LINK_REPLY          '1' replies to each X post with its tagged match link (default off: X bills link posts at a higher rate)
 *   X_INPLAY_DAILY_CAP           X posts per UK day (default 6)
 *   X_INPLAY_LEAGUES             API-Football league ids for X (default: 14 leagues, see lib/inplayFlagsX)
 *   INPLAY_RESULTS               '0' stops both follow-ups, the match cards and the nightly picture
 *   API_FOOTBALL_KEY             needed for the follow-ups; without it they are skipped
 *   X_INPLAY_RESULTS_CAP         X posts a day kept for follow-ups, out of X_INPLAY_DAILY_CAP (default 2)
 *   SITE_URL                     default https://maxedge.live
 *   DRY_RUN=1                    read and print, post nothing, write nothing
 */

const { createClient } = require('@supabase/supabase-js');
const { postWebhook, postWebhookFiles, channelEnabled } = require('./lib/discordClient');
const { flagCard } = require('./lib/flagCard');
const { cleanMatch } = require('./lib/flagText');
const { loadHistory, historyFor } = require('./lib/flagHistory');
const { mainFlag, finishedMatch, grade, resultLine, resultStory, resultPost, xResultText, byLeague, RESULT_FRAMES,
  nightRow, nightPost, xNightText, NIGHT_FRAMES } = require('./lib/flagResult');
const { flagResultCard } = require('./lib/flagResultCard');
const { flagNightCards, ROWS_PER_PAGE } = require('./lib/flagNightCard');
const apiQuota = require('./lib/apiFootballQuota');
const { chunk } = require('./lib/matchEvents');
const { newFlags, flagPost, withCard, readyToPost, clockPossible } = require('./lib/inplayFlags');
const { xEligible, xFlagText, xLinkReply, leaguesFrom, FRAMES } = require('./lib/inplayFlagsX');
const { postTweet, uploadImage, getXConfig } = require('./lib/xClient');
const { mayPost } = require('./lib/xGuard');

/** X has its own switch: X_INPLAY_ENABLED must be exactly '1'. Fails closed. */
const xEnabled = () => process.env.X_INPLAY_ENABLED === '1';
const X_DAILY_CAP = Number(process.env.X_INPLAY_DAILY_CAP) || 6;
const X_MAX_PER_PASS = 2;
const RESULTS_ON = process.env.INPLAY_RESULTS !== '0';
const X_RESULTS_CAP = process.env.X_INPLAY_RESULTS_CAP ? Number(process.env.X_INPLAY_RESULTS_CAP) : 2;
const ENDED_DISCORD = 'ended:discord', ENDED_X = 'ended:x';
/** Discord-only rows share this ledger; none of them is an X post. */
const DISCORD_KEYS = '%discord%';
const isFollowUp = key => /^(ended|night):/.test(key);

/** Card off with INPLAY_FLAGS_CARD=0; any other value (or unset) draws it. */
const CARD_ON = process.env.INPLAY_FLAGS_CARD !== '0';

// Kit colours for clubs the card's KITS table does not know, from the most
// common lineups.team_colors row per team name. Read once per team per run;
// a failed read just leaves the neutral disc.
const TEAM_COLORS = new Map();
async function loadTeamColors(supabase, tracker) {
  const names = [...new Set(tracker.flatMap(m => [m.homeFeedName, m.awayFeedName]).filter(n => n && !TEAM_COLORS.has(n)))];
  if (!names.length) return;
  const { data, error } = await supabase.from('lineups').select('team_name, team_colors')
    .in('team_name', names).not('team_colors', 'is', null).order('fetched_at', { ascending: false }).limit(names.length * 12);
  if (error) { console.log(`[inplayFlags] team colours read failed (${error.message})`); return; }
  for (const n of names) {
    const tally = new Map();
    for (const r of data ?? []) {
      if (r.team_name !== n || !r.team_colors?.primary) continue;
      const k = JSON.stringify(r.team_colors);
      tally.set(k, (tally.get(k) ?? 0) + 1);
    }
    const best = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
    TEAM_COLORS.set(n, best ? JSON.parse(best[0]) : null);
  }
}
// What happened after earlier flags, read once per run (lib/flagHistory).
let HISTORY = null;
const cardOpts = (m, f) => ({ history: historyFor(HISTORY, m, f), colors: { home: TEAM_COLORS.get(m.homeFeedName) ?? null, away: TEAM_COLORS.get(m.awayFeedName) ?? null } });

/**
 * Post the card with the embed; if the card cannot be drawn, post the
 * text embed alone. A failed render must never cost the post itself.
 */
async function send(webhook, match, flag, payload) {
  if (!CARD_ON) return postWebhook(webhook, payload);
  let png = null;
  try { png = await flagCard(match, flag, cardOpts(match, flag)); }
  catch (e) { console.log(`[inplayFlags] card render failed (${e.message}), posting text only`); }
  if (!png) return postWebhook(webhook, payload);
  return postWebhookFiles(webhook, withCard(payload, 'flag.png'), [{
    name: 'flag.png', data: png, type: 'image/png',
    description: `${match.homeTeam} ${match.homeGoals}-${match.awayGoals} ${match.awayTeam}. ${flag.title}. ${flag.detail ?? ''}`,
  }]);
}

const SITE_URL = (process.env.SITE_URL || 'https://maxedge.live').replace(/\/$/, '');
const LOOP_MIN = Number(process.env.INPLAY_FLAGS_LOOP_MIN) || 25;
const POLL_SEC = Math.max(60, Number(process.env.INPLAY_FLAGS_POLL_SEC) || 180);
const MAX_POSTS_PER_PASS = 15;
const DRY_RUN = process.env.DRY_RUN === '1';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJson(path) {
  const res = await fetch(`${SITE_URL}${path}`, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'maxedge-inplay-flags' } });
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}`);
  return res.json();
}

async function postedFor(supabase, matchIds) {
  const map = new Map();
  if (!matchIds.length) return map;
  const { data, error } = await supabase.from('inplay_flag_posts')
    .select('match_id, flag_key').in('match_id', matchIds);
  if (error) throw new Error(`inplay_flag_posts read: ${error.message}`);
  for (const r of data ?? []) {
    if (!map.has(r.match_id)) map.set(r.match_id, new Set());
    map.get(r.match_id).add(r.flag_key);
  }
  return map;
}

// When this run first saw each match's current score. See lib/inplayFlags.settled.
const SCORE_SEEN = new Map();

async function pass(supabase, webhook, { discord = true, x = false } = {}) {
  const gate = await getJson('/api/inplay/live');
  if (!gate?.live) return { live: false, posted: 0 };

  const board = await getJson('/api/inplay');
  const live = Array.isArray(board?.tracker) ? board.tracker : [];
  const settledRows = readyToPost(live, SCORE_SEEN).map(cleanMatch);
  const { data: starts, error: kErr } = await supabase.from('matches').select('id, kickoff_at').in('id', settledRows.map(m => m.id));
  if (kErr) console.log(`[inplayFlags] kick-off read failed (${kErr.message})`);
  const kickoff = new Map((starts ?? []).map(r => [r.id, r.kickoff_at]));
  const tracker = settledRows.filter(m => clockPossible(m, kickoff.get(m.id)));
  if (tracker.length < settledRows.length) console.log(`[inplayFlags] ${settledRows.length - tracker.length} match(es) held: clock ahead of kick-off`);
  HISTORY ??= await loadHistory(supabase);
  const posted = await postedFor(supabase, tracker.map(m => m.id));
  if (CARD_ON) await loadTeamColors(supabase, tracker).catch(e => console.log(`[inplayFlags] team colours: ${e.message}`));
  const todo = discord ? newFlags(tracker, posted).slice(0, MAX_POSTS_PER_PASS) : [];
  console.log(`[inplayFlags] ${live.length} live match(es), ${live.length - settledRows.length} waiting on a fresh goal, ${todo.length} new flag(s)`);

  let sent = 0;
  for (const { match, flag, key } of todo) {
    const payload = flagPost(match, flag, historyFor(HISTORY, match, flag));
    if (DRY_RUN) { console.log(JSON.stringify({ key, ...payload.embeds[0] })); continue; }

    const { error: claimErr } = await supabase.from('inplay_flag_posts').insert({ match_id: match.id, flag_key: key });
    if (claimErr) {
      if (/duplicate key/.test(claimErr.message)) continue;   // another run got it
      throw new Error(`inplay_flag_posts claim: ${claimErr.message}`);
    }
    try {
      const res = await send(webhook, match, flag, payload);
      sent++;
      if (res?.message_id) {
        await supabase.from('inplay_flag_posts').update({ external_msg_id: res.message_id })
          .eq('match_id', match.id).eq('flag_key', key);
      }
    } catch (e) {
      if (e.discordRejected) {
        await supabase.from('inplay_flag_posts').delete().eq('match_id', match.id).eq('flag_key', key);
      }
      console.log(`[inplayFlags] post failed (${e.message}) for ${match.homeTeam} v ${match.awayTeam} ${key}`);
    }
  }
  if (x) {
    try { sent += await xPass(supabase, tracker); }
    catch (e) { console.log(`[inplayFlags:x] pass failed: ${e.message}`); }   // X never stops Discord
  }
  return { live: true, posted: sent };
}

// ── X ───────────────────────────────────────────────────────────────────────

const ukDayStart = (now = new Date()) => {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now);
  const off = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', timeZoneName: 'shortOffset' })
    .formatToParts(now).find(p => p.type === 'timeZoneName')?.value.replace('GMT', '') || '+0';
  const [h, mm = '0'] = off.split(':');
  const sign = h.startsWith('-') ? '-' : '+';
  return new Date(`${d}T00:00:00${sign}${String(Math.abs(Number(h))).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
};

async function xLedger(supabase, matchIds) {
  const posted = new Map();
  if (matchIds.length) {
    const { data, error } = await supabase.from('inplay_flag_x_posts').select('match_id, flag_key').in('match_id', matchIds);
    if (error) throw new Error(`inplay_flag_x_posts read: ${error.message}`);
    for (const r of data ?? []) {
      if (!posted.has(r.match_id)) posted.set(r.match_id, new Set());
      posted.get(r.match_id).add(r.flag_key);
    }
  }
  const { data: todays, error: cErr } = await supabase.from('inplay_flag_x_posts')
    .select('flag_key').not('flag_key', 'like', DISCORD_KEYS).gte('posted_at', ukDayStart().toISOString()).limit(1000);
  if (cErr) throw new Error(`inplay_flag_x_posts count: ${cErr.message}`);
  const { data: recent, error: rErr } = await supabase.from('inplay_flag_x_posts')
    .select('skeleton').not('flag_key', 'like', DISCORD_KEYS).order('posted_at', { ascending: false }).limit(8);
  if (rErr) throw new Error(`inplay_flag_x_posts recent: ${rErr.message}`);
  const keys = (todays ?? []).map(t => t.flag_key);
  return { posted, today: keys.length, live: keys.filter(k => !isFollowUp(k)).length, recent: (recent ?? []).map(r => r.skeleton).filter(Boolean) };
}

async function leagueIds(supabase, matchIds) {
  const map = new Map();
  if (!matchIds.length) return map;
  const { data, error } = await supabase.from('matches').select('id, league:leagues ( external_id )').in('id', matchIds);
  if (error) throw new Error(`matches league read: ${error.message}`);
  for (const r of data ?? []) map.set(r.id, r.league?.external_id ?? null);
  return map;
}

/** The first frame (rotating from `start`) the similarity guard accepts. */
function pickText(match, flag, start, ctx, frame = i => xFlagText(match, flag, i), frames = FRAMES.length) {
  for (let k = 0; k < frames; k++) {
    const text = frame(start + k);
    const verdict = mayPost({ text, recentSkeletons: ctx.recent, postedToday: ctx.today,
      env: { ...process.env, X_POSTING_ENABLED: '1', X_DAILY_CAP: String(X_DAILY_CAP) } });
    if (verdict.ok) return { text, skeleton: verdict.skeleton };
    if (verdict.reason !== 'too-similar') return { refused: verdict.reason };
  }
  return { refused: 'too-similar' };
}

async function xPass(supabase, tracker) {
  const ids = tracker.map(m => m.id);
  const [ctx, leagues] = await Promise.all([xLedger(supabase, ids), leagueIds(supabase, ids)]);
  // Follow-ups come last, so live flags would always take their places: keep some back.
  const liveCap = RESULTS_ON ? Math.max(1, X_DAILY_CAP - X_RESULTS_CAP) : X_DAILY_CAP;
  const full = () => ctx.live >= liveCap || ctx.today >= X_DAILY_CAP;
  if (full()) { console.log(`[inplayFlags:x] live cap ${ctx.live}/${liveCap}, ${ctx.today}/${X_DAILY_CAP} today`); return 0; }
  const allowed = leaguesFrom();
  const todo = newFlags(tracker, ctx.posted)
    .filter(({ match, flag }) => xEligible(flag, leagues.get(match.id), allowed, match))
    .slice(0, X_MAX_PER_PASS);
  console.log(`[inplayFlags:x] ${todo.length} flag(s) for X, ${ctx.live}/${liveCap} live, ${ctx.today}/${X_DAILY_CAP} today`);

  let sent = 0;
  for (const { match, flag, key } of todo) {
    if (full()) break;
    const pick = pickText(match, flag, ctx.today, ctx);
    if (!pick.text) { console.log(`[inplayFlags:x] refused (${pick.refused}) ${key}`); continue; }
    if (DRY_RUN) { console.log(`[inplayFlags:x] would post:\n${pick.text}`); continue; }

    let png;
    try { png = await flagCard(match, flag, cardOpts(match, flag)); }
    catch (e) { console.log(`[inplayFlags:x] card failed (${e.message}), skipping X for ${key}`); continue; }

    const { error: claimErr } = await supabase.from('inplay_flag_x_posts')
      .insert({ match_id: match.id, flag_key: key, skeleton: pick.skeleton });
    if (claimErr) {
      if (/duplicate key/.test(claimErr.message)) continue;
      throw new Error(`inplay_flag_x_posts claim: ${claimErr.message}`);
    }
    try {
      const mediaId = await uploadImage(png);
      const res = await postTweet(pick.text, { mediaIds: [mediaId] });
      sent++; ctx.today++; ctx.live++; ctx.recent.unshift(pick.skeleton);
      await supabase.from('inplay_flag_x_posts').update({ external_msg_id: res.message_id })
        .eq('match_id', match.id).eq('flag_key', key);
      if (process.env.X_INPLAY_LINK_REPLY === '1') {
        // The post is already out and ledgered, so a failed reply costs only the link.
        try { await postTweet(xLinkReply(match), { replyTo: res.message_id }); }
        catch (e) { console.log(`[inplayFlags:x] link reply failed (${e.message}) ${key}`); }
      }
    } catch (e) {
      // A refusal (bad key, 429, failed upload) proves nothing went out:
      // release the claim. A timeout proves nothing either way: keep it.
      if (e.xRejected) {
        await supabase.from('inplay_flag_x_posts').delete().eq('match_id', match.id).eq('flag_key', key);
      }
      console.log(`[inplayFlags:x] failed (${e.message}) for ${match.homeTeam} v ${match.awayTeam} ${key}`);
      if (e.status === 401 || e.status === 403) break;   // credentials: stop trying this pass
    }
  }
  return sent;
}

// ── how it ended ────────────────────────────────────────────────────────────

/** A follow-up is only news near the whistle: nothing that kicked off longer ago than this. */
const RESULT_WINDOW_MIN = 200;
/** No match has finished before this, so none is asked about sooner. */
const EARLIEST_END_MIN = 105;

async function fetchFixtures(externalIds) {
  const key = process.env.API_FOOTBALL_KEY;
  const out = new Map();
  for (const ids of chunk(externalIds)) {
    const res = await fetch(`https://v3.football.api-sports.io/fixtures?ids=${ids.join('-')}`,
      { headers: { 'x-apisports-key': key }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`API-Football HTTP ${res.status}`);
    apiQuota.report(Object.fromEntries(res.headers));
    for (const fx of (await res.json())?.response ?? []) out.set(String(fx?.fixture?.id), fx);
  }
  return out;
}

/** Claim, post, record. The claim is released only when the channel proved nothing went out. */
async function once(supabase, matchId, key, skeleton, post) {
  const row = () => supabase.from('inplay_flag_x_posts');
  const { error } = await row().insert({ match_id: matchId, flag_key: key, skeleton });
  if (error) { if (/duplicate key/.test(error.message)) return false; throw new Error(`follow-up claim: ${error.message}`); }
  try {
    const res = await post();
    if (res?.message_id) await row().update({ external_msg_id: res.message_id }).eq('match_id', matchId).eq('flag_key', key);
    return true;
  } catch (e) {
    if (e.discordRejected || e.xRejected) await row().delete().eq('match_id', matchId).eq('flag_key', key);
    console.log(`[inplayFlags:ended] ${key} failed (${e.message})`);
    return false;
  }
}

/** Clubs whose lineup carried no kit get the most common one we hold, as on the flag card. */
async function fillKits(supabase, matches) {
  const plain = matches.filter(m => !m.colors.home || !m.colors.away);
  if (CARD_ON && plain.length) await loadTeamColors(supabase, plain).catch(e => console.log(`[inplayFlags:ended] team colours: ${e.message}`));
  for (const m of plain) m.colors = { home: m.colors.home ?? TEAM_COLORS.get(m.homeFeedName) ?? null, away: m.colors.away ?? TEAM_COLORS.get(m.awayFeedName) ?? null };
}

/** The clearest flag that really happened: one raised on a struck-off goal is passed over. */
function gradedFlag(match, flags) {
  const rest = [...flags];
  for (let f = mainFlag(rest); f; f = mainFlag(rest)) {
    const outcome = grade(match, f);
    if (outcome) return { flag: f, outcome };
    rest.splice(rest.indexOf(f), 1);
  }
  return null;
}

async function endedPass(supabase, webhook, { discord = true, x = false, now = Date.now(), getFixtures = fetchFixtures } = {}) {
  const since = new Date(now - RESULT_WINDOW_MIN * 60000).toISOString();
  const { data: flags, error } = await supabase.from('v_inplay_flag_outcomes')
    .select('match_id, flag_key, kind, side, est_minute, posted_at, home, away').gte('posted_at', since).limit(1000);
  if (error) throw new Error(`flags read: ${error.message}`);
  const byMatch = new Map();
  for (const f of flags ?? []) byMatch.set(f.match_id, [...(byMatch.get(f.match_id) ?? []), f]);
  if (!byMatch.size) return 0;

  const ids = [...byMatch.keys()];
  const { data: ledger, error: lErr } = await supabase.from('inplay_flag_x_posts').select('match_id, flag_key, external_msg_id').in('match_id', ids);
  if (lErr) throw new Error(`follow-up ledger read: ${lErr.message}`);
  const has = (id, key) => (ledger ?? []).some(r => r.match_id === id && r.flag_key === key);
  // X follows up only on a flag X carried, and with that same flag.
  const xFlags = id => byMatch.get(id).filter(f => has(id, f.flag_key));
  const wants = id => ({ discord: discord && !has(id, ENDED_DISCORD), x: x && !has(id, ENDED_X) && xFlags(id).length > 0 });

  const { data: rows, error: mErr } = await supabase.from('matches')
    .select('id, external_id, kickoff_at, league:leagues ( name, external_id )').in('id', ids);
  if (mErr) throw new Error(`matches read: ${mErr.message}`);
  const due = (rows ?? []).filter(m => {
    const mins = (now - Date.parse(m.kickoff_at)) / 60000, w = wants(m.id);
    return m.external_id && mins >= EARLIEST_END_MIN && mins <= RESULT_WINDOW_MIN && (w.discord || w.x);
  });
  if (!due.length) return 0;

  const fixtures = await getFixtures(due.map(m => String(m.external_id)));
  const ready = [];
  for (const m of due) {
    const [first] = byMatch.get(m.id);
    const match = finishedMatch(fixtures.get(String(m.external_id)),
      { id: m.id, home: first.home, away: first.away, league: m.league?.name, leagueExt: m.league?.external_id });
    if (match) ready.push({ match, w: wants(m.id) });
  }
  console.log(`[inplayFlags:ended] ${due.length} flagged match(es) near full time, ${ready.length} finished`);

  await fillKits(supabase, ready.map(r => r.match));

  const story = (match, flag) => {
    const outcome = flag ? grade(match, flag) : null;
    if (!outcome) return null;
    return { match, flag, line: resultLine(match, flag, outcome), steps: resultStory(match, flag) };
  };
  let sent = 0;
  for (const { match, w } of ready.filter(r => r.w.discord).slice(0, MAX_POSTS_PER_PASS)) {
    const s = story(match, gradedFlag(match, byMatch.get(match.id))?.flag);
    if (!s) continue;
    const payload = resultPost(match, s.flag, s.line);
    if (DRY_RUN) { console.log(JSON.stringify({ key: ENDED_DISCORD, ...payload.embeds[0] })); continue; }
    let png = null;
    if (CARD_ON) try { png = await flagResultCard(match, s.flag, s.line, s.steps); }
      catch (e) { console.log(`[inplayFlags:ended] card failed (${e.message}), posting text only`); }
    if (await once(supabase, match.id, ENDED_DISCORD, null, () => (png
      ? postWebhookFiles(webhook, withCard(payload, 'ended.png'), [{ name: 'ended.png', data: png, type: 'image/png',
        description: `Full-time: ${match.homeTeam} ${match.homeGoals}-${match.awayGoals} ${match.awayTeam}. ${s.line}` }])
      : postWebhook(webhook, payload)))) sent++;
  }

  if (!ready.some(r => r.w.x)) return sent;
  const { count, error: nErr } = await supabase.from('inplay_flag_x_posts').select('match_id', { count: 'exact', head: true })
    .eq('flag_key', ENDED_X).gte('posted_at', ukDayStart().toISOString());
  if (nErr) throw new Error(`follow-up count: ${nErr.message}`);
  let today = count ?? 0;
  const ctx = await xLedger(supabase, []);
  const queue = ready.filter(r => r.w.x).map(r => story(r.match, mainFlag(xFlags(r.match.id)))).filter(Boolean).sort(byLeague);
  for (const { match, flag, line, steps } of queue) {
    if (today >= X_RESULTS_CAP || ctx.today >= X_DAILY_CAP) break;
    // Under our own flag post, so the question sits above the answer.
    const replyTo = (ledger ?? []).find(l => l.match_id === match.id && l.flag_key === flag.flag_key)?.external_msg_id ?? null;
    const pick = pickText(match, flag, ctx.today, ctx, i => xResultText(match, flag, line, i), RESULT_FRAMES.length);
    if (!pick.text) { console.log(`[inplayFlags:ended] X refused (${pick.refused})`); continue; }
    if (DRY_RUN) { console.log(`[inplayFlags:ended] would post to X:\n${pick.text}`); today++; continue; }
    let png;
    try { png = await flagResultCard(match, flag, line, steps); }
    catch (e) { console.log(`[inplayFlags:ended] X card failed (${e.message}), skipped`); continue; }
    if (await once(supabase, match.id, ENDED_X, pick.skeleton, async () => postTweet(pick.text, { mediaIds: [await uploadImage(png)], replyTo }))) {
      sent++; today++; ctx.today++; ctx.recent.unshift(pick.skeleton);
    }
  }
  return sent;
}

// ── what happened next: one picture a night ─────────────────────────────────

/** UK clock, with the day turning over at 06:00 so a late finish belongs to the evening before. */
function ukEvening(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(now)).map(x => [x.type, x.value]));
  const back = Number(p.hour) < 6;
  const day = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) - (back ? 1 : 0)));
  return { date: day.toISOString().slice(0, 10), minute: Number(p.hour) * 60 + Number(p.minute) + (back ? 1440 : 0),
    label: new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(day).replace(',', '') };
}

/**
 * Which version X gets on a UK date. Strictly alternate: seven is odd, so over
 * any fortnight each version gets every weekday once.
 */
const nightVariant = date => (Math.round(Date.parse(`${date}T00:00:00Z`) / 86400000) % 2 === 0 ? 'cards' : 'picture');

const NIGHT_FROM = 22 * 60 + 15;       // earliest post
const NIGHT_FORCE = 23 * 60 + 30;      // go without a match still waiting by now
const NIGHT_UNTIL = 25 * 60 + 30;      // 01:30: too late to be tonight's news
const LAST_KICKOFF = 21 * 60 + 30;     // a later game cannot finish in time
const NIGHT_MIN_ROWS = 3;
const X_NIGHT_PAGES = 2, DISCORD_NIGHT_PAGES = 10;
const IN_PLAY = new Set(['NS', '1H', 'HT', '2H', 'ET', 'BT', 'P', 'LIVE', 'INT', 'SUSP']);
/** The ledger is keyed on a match id; the night has none, so it gets one made from its date. */
const nightId = date => `00000000-0000-4000-8000-0000${date.replace(/-/g, '')}`;

async function nightPass(supabase, webhook, { discord = true, x = false, now = Date.now(), getFixtures = fetchFixtures } = {}) {
  const t = ukEvening(now);
  if (t.minute < NIGHT_FROM || t.minute > NIGHT_UNTIL) return 0;
  const id = nightId(t.date), toX = x && nightVariant(t.date) === 'picture';
  const { data: gone, error: gErr } = await supabase.from('inplay_flag_x_posts').select('flag_key').eq('match_id', id);
  if (gErr) throw new Error(`night ledger read: ${gErr.message}`);
  const need = { discord: discord && !(gone ?? []).some(g => g.flag_key === 'night:discord'), x: toX && !(gone ?? []).some(g => g.flag_key === 'night:x') };
  if (!need.discord && !need.x) return 0;

  const { data: flags, error } = await supabase.from('v_inplay_flag_outcomes')
    .select('match_id, flag_key, kind, side, est_minute, posted_at, home, away').gte('posted_at', new Date(now - 20 * 3600000).toISOString()).limit(1000);
  if (error) throw new Error(`flags read: ${error.message}`);
  const byMatch = new Map();
  for (const f of flags ?? []) byMatch.set(f.match_id, [...(byMatch.get(f.match_id) ?? []), f]);
  if (byMatch.size < NIGHT_MIN_ROWS) return 0;
  const { data: rows, error: mErr } = await supabase.from('matches')
    .select('id, external_id, kickoff_at, league:leagues ( name, external_id )').in('id', [...byMatch.keys()]);
  if (mErr) throw new Error(`matches read: ${mErr.message}`);
  const games = (rows ?? []).filter(m => { const k = ukEvening(Date.parse(m.kickoff_at)); return m.external_id && k.date === t.date && k.minute <= LAST_KICKOFF; });
  if (games.length < NIGHT_MIN_ROWS) return 0;

  const fixtures = await getFixtures(games.map(m => String(m.external_id)));
  const done = [], waiting = [];
  for (const m of games) {
    const fx = fixtures.get(String(m.external_id)), [first] = byMatch.get(m.id);
    const match = finishedMatch(fx, { id: m.id, home: first.home, away: first.away, league: m.league?.name, leagueExt: m.league?.external_id });
    if (match) done.push(match);
    else if (!fx || IN_PLAY.has(fx.fixture?.status?.short) || fx.fixture?.status?.short === 'FT') waiting.push(m.id);   // FT: goals not all in yet
  }
  if (waiting.length && t.minute < NIGHT_FORCE) { console.log(`[inplayFlags:night] waiting on ${waiting.length} of ${games.length} match(es)`); return 0; }

  await fillKits(supabase, done);
  const lines = done.map(match => { const g = gradedFlag(match, byMatch.get(match.id)); return g && nightRow(match, g.flag, g.outcome); }).filter(Boolean).sort(byLeague);
  console.log(`[inplayFlags:night] ${lines.length} match(es) for ${t.date}, X gets ${nightVariant(t.date)}`);
  if (lines.length < NIGHT_MIN_ROWS) return 0;

  let sent = 0;
  if (need.discord) {
    const shown = lines.slice(0, DISCORD_NIGHT_PAGES * ROWS_PER_PAGE);
    const pages = await flagNightCards(shown, t.label);
    const names = pages.map((_, i) => `night-${i + 1}.png`), payload = nightPost(shown, t.label, names);
    if (DRY_RUN) console.log(JSON.stringify({ key: 'night:discord', pages: pages.length, ...payload.embeds[0] }));
    else if (await once(supabase, id, 'night:discord', null, () => postWebhookFiles(webhook, payload, pages.map((data, i) => ({
      name: names[i], data, type: 'image/png',
      description: shown.slice(i * ROWS_PER_PAGE, (i + 1) * ROWS_PER_PAGE).map(l => `${l.home} ${l.homeGoals}-${l.awayGoals} ${l.away}: ${l.after}`).join('. '),
    }))))) sent++;
  }
  if (need.x) {
    const ctx = await xLedger(supabase, []), shown = lines.slice(0, X_NIGHT_PAGES * ROWS_PER_PAGE);
    const pick = pickText(null, null, ctx.today, ctx, i => xNightText(shown, i), NIGHT_FRAMES.length);
    if (!pick.text) console.log(`[inplayFlags:night] X refused (${pick.refused})`);
    else if (DRY_RUN) console.log(`[inplayFlags:night] would post to X:\n${pick.text}`);
    else {
      const pages = await flagNightCards(shown, t.label);
      if (await once(supabase, id, 'night:x', pick.skeleton, async () => {
        const mediaIds = [];
        for (const p of pages) mediaIds.push(await uploadImage(p));
        return postTweet(pick.text, { mediaIds });
      })) sent++;
    }
  }
  return sent;
}

async function run() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  const webhook = process.env.DISCORD_WEBHOOK_INPLAY;
  const discord = DRY_RUN || (channelEnabled() && !!webhook);
  let x = xEnabled();
  if (x && !DRY_RUN) {
    try { getXConfig(); } catch (e) { console.log(`[inplayFlags:x] ${e.message}, X off this run`); x = false; }
  }
  if (!discord && !x) { console.log('[inplayFlags] neither Discord nor X is switched on, nothing to do'); return; }

  const supabase = createClient(url, key);
  const deadline = Date.now() + LOOP_MIN * 60 * 1000;
  let total = 0;
  for (;;) {
    // First, and even when nothing is live: the last match of the night ends after the gate shuts.
    if (RESULTS_ON && process.env.API_FOOTBALL_KEY) {
      // Neither ever stops the live flags.
      const cards = x && nightVariant(ukEvening().date) === 'cards';
      if (cards) try { total += await endedPass(supabase, webhook, { discord: false, x: true }); }
        catch (e) { console.log(`[inplayFlags:ended] pass failed: ${e.message}`); }
      try { total += await nightPass(supabase, webhook, { discord, x }); }
      catch (e) { console.log(`[inplayFlags:night] pass failed: ${e.message}`); }
    }
    const r = await pass(supabase, webhook, { discord, x });
    total += r.posted;
    if (!r.live) { console.log('[inplayFlags] nothing in play, stopping'); break; }
    if (DRY_RUN || Date.now() + POLL_SEC * 1000 > deadline) break;
    await sleep(POLL_SEC * 1000);
  }
  if (!DRY_RUN) await apiQuota.persistQuota(supabase);
  console.log(`[inplayFlags] done: ${total} posted`);
}

if (require.main === module) {
  run().catch(e => { console.error(e.message || e); process.exit(1); });
}

module.exports = { run, pass, xPass, endedPass, nightPass, ukEvening, nightVariant, nightId, pickText, ukDayStart };
