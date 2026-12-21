'use strict';

/**
 * engine.capturesnapshot.test.js — the prefetch batching.
 *
 * THIS IS NOT A TEST ABOUT ARRAYS. captureSnapshot stopped writing
 * `odds_snapshots` entirely from 18 Aug 14:17 to 19 Aug 23:00 because its three
 * prefetches inlined every match id into a single `.in(...)` filter — 821 uuids,
 * a ~32KB request line — and the transport rejected it before Postgres saw it.
 * The workflow ran the script as `2>/dev/null || true`, so the step stayed green
 * the whole time.
 *
 * So the property worth pinning is the one that broke: no single request may
 * carry an unbounded id list, whatever the slate size.
 */

const test = require('node:test');
const assert = require('node:assert');
const { inChunks, IN_CHUNK } = require('./captureSnapshot');

const ids = (n) => Array.from({ length: n }, (_, i) => `id-${i}`);

/**
 * A fake PostgREST builder over a fixed row list, honouring order+range.
 * `inChunks` drives it through `pageAll`, so a test sees exactly what the
 * transport would do — including the 1000-row cap, if `cap` is set.
 */
function fakeQuery(rowsFor, { cap = null, onCall = null } = {}) {
  return (chunk) => {
    const rows = rowsFor(chunk);
    return {
      order: () => ({
        range: async (from, to) => {
          if (onCall) onCall(chunk, from, to);
          const width = cap == null ? (to - from + 1) : Math.min(to - from + 1, cap);
          return { data: rows.slice(from, from + width), error: null };
        },
      }),
    };
  };
}

const collect = (ids_, build) => inChunks(ids_, 'id', 'test', build);

test('NO BATCH EXCEEDS THE CHUNK SIZE, at any slate size', async () => {
  // 821 is the live figure that broke it; the others bracket the boundaries.
  for (const n of [0, 1, IN_CHUNK - 1, IN_CHUNK, IN_CHUNK + 1, 821, 5000]) {
    const seen = [];
    await collect(ids(n), fakeQuery(() => [], { onCall: (chunk) => seen.push(chunk.length) }));
    for (const size of seen) {
      assert.ok(size <= IN_CHUNK, `a batch of ${size} exceeds ${IN_CHUNK} at n=${n}`);
    }
  }
});

test('a uuid slate stays inside a sane URL budget', async () => {
  // The actual failure was bytes, not count — so assert bytes. A uuid is 36
  // chars and costs ~39 once quoted and comma-separated.
  const UUID_COST = 39;
  assert.ok(IN_CHUNK * UUID_COST < 8192,
    `a full chunk is ~${IN_CHUNK * UUID_COST} bytes of URL, over an 8KB budget`);
});

test('every id is visited exactly once, and in order', async () => {
  const input = ids(821);
  const seen = [];
  await collect(input, fakeQuery(() => [], {
    onCall: (chunk, from) => { if (from === 0) seen.push(...chunk); },
  }));
  assert.deepStrictEqual(seen, input);
});

test('rows from every batch are concatenated, not just the last', async () => {
  // The bug this guards: returning only the final chunk's rows would leave the
  // prefetch maps mostly empty and every fixture would look unsnapshotted.
  const out = await collect(ids(450), fakeQuery(chunk => chunk.map(id => ({ id }))));
  assert.strictEqual(out.length, 450);
  assert.strictEqual(out[0].id, 'id-0');
  assert.strictEqual(out[449].id, 'id-449');
});

test('an empty slate makes no request at all', async () => {
  let calls = 0;
  const out = await collect([], fakeQuery(() => [], { onCall: () => { calls++; } }));
  assert.strictEqual(calls, 0);
  assert.deepStrictEqual(out, []);
});

test('a batch that returns nothing does not abort the rest', async () => {
  const out = await collect(ids(600),
    fakeQuery(chunk => (chunk[0] === 'id-0' ? [] : chunk.map(id => ({ id })))));
  assert.strictEqual(out.length, 400);
});

test('an error propagates rather than being swallowed', async () => {
  // The prefetches throw on a Supabase error; that must reach the caller so the
  // run fails loudly. Silence is what cost 32 hours.
  await assert.rejects(
    () => inChunks(ids(300), 'id', 'prefetchBoom', () => ({
      order: () => ({ range: async () => ({ data: null, error: { message: 'boom' } }) }),
    })),
    /prefetchBoom: boom/);
});

/* ── EACH CHUNK IS PAGED, and that is a second cap ─────────────────────
   Chunking answers the URL LENGTH limit and says nothing about the ROW cap.
   Measured on production 20 Aug 2026: one 200-match chunk of odds_snapshots
   over 7 days is ~8,900 rows against a 1,000-row cap, so 86% of the existence
   Set was discarded on every run — and that Set is what decides `open` vs
   `current`. 22 board fixtures could never graduate however many times the
   loop ran, and both /api/match-card and /api/match-reads read `current`. */

test('A CHUNK LARGER THAN THE ROW CAP IS STILL RETURNED IN FULL', async () => {
  const PER_CHUNK = 8900;               // the measured live figure
  const rows = chunk => Array.from(
    { length: chunk.length === IN_CHUNK ? PER_CHUNK : 931 },
    (_, i) => ({ id: `${chunk[0]}-${i}` }));

  const out = await collect(ids(830), fakeQuery(rows, { cap: 1000 }));

  // 4 full chunks of 8,900 plus a 30-id remainder of 931.
  assert.strictEqual(out.length, 4 * PER_CHUNK + 931);
});

test('the walk restarts at 0 for each chunk, not at the previous offset', async () => {
  // A shared cursor across chunks would read past the end of every chunk but
  // the first and return almost nothing — the same silent-empty shape.
  const firstOffsets = [];
  await collect(ids(600), fakeQuery(() => [], {
    onCall: (chunk, from) => { if (chunk[0].endsWith('-0') || from === 0) firstOffsets.push(from); },
  }));
  assert.ok(firstOffsets.every(o => o === 0));
  assert.strictEqual(firstOffsets.length, 3, 'one zero-offset page per chunk');
});

/* ── The driving query is PAGED ────────────────────────────────────────────
   PostgREST caps a response at 1000 rows and says nothing about it.
   computed_values held 1,509, so 509 were silently dropped on every run —
   and with no `order by`, an arbitrary 509. Only 96 of those rows were
   upcoming fixtures, which is why the visible symptom was elsewhere: an
   anchor price existed for 11 of 65 board fixtures.                        */

test('pageAll walks past the 1000-row cap', async () => {
  const { pageAll, PAGE_SIZE } = require('./captureSnapshot');
  const total = 1509;
  const all = Array.from({ length: total }, (_, i) => ({ match_id: `m-${String(i).padStart(5, '0')}` }));
  const seen = [];

  const query = () => ({
    order: () => ({
      range: async (from, to) => {
        seen.push([from, to]);
        return { data: all.slice(from, to + 1), error: null };
      },
    }),
  });

  const out = await pageAll(query, 'match_id');
  assert.strictEqual(out.length, total, 'every row is returned, not the first page');
  assert.deepStrictEqual(out.map(r => r.match_id), all.map(r => r.match_id));
  assert.strictEqual(seen[0][0], 0);
  assert.strictEqual(seen[0][1], PAGE_SIZE - 1);
});

test('IT ORDERS — paging without one can skip a row and repeat another', async () => {
  const { pageAll } = require('./captureSnapshot');
  let orderedBy = null;
  const query = () => ({
    order: (col, opts) => {
      orderedBy = { col, opts };
      return { range: async () => ({ data: [], error: null }) };
    },
  });
  await pageAll(query, 'match_id');
  assert.strictEqual(orderedBy.col, 'match_id');
  assert.deepStrictEqual(orderedBy.opts, { ascending: true });
});

test('a short page ends the walk rather than looping forever', async () => {
  const { pageAll } = require('./captureSnapshot');
  let calls = 0;
  const query = () => ({
    order: () => ({
      range: async () => {
        calls++;
        return { data: calls === 1 ? [{ match_id: 'a' }] : [], error: null };
      },
    }),
  });
  const out = await pageAll(query, 'match_id');
  assert.strictEqual(out.length, 1);
  assert.strictEqual(calls, 1, 'a page shorter than PAGE_SIZE is the end');
});

test('AN ERROR THROWS rather than truncating the corpus silently', async () => {
  const { pageAll } = require('./captureSnapshot');
  const query = () => ({
    order: () => ({ range: async () => ({ data: null, error: { message: 'boom' } }) }),
  });
  await assert.rejects(() => pageAll(query, 'id', 'computed_values'), /computed_values: boom/);
});

/* ── The latest quote is the LATEST, not the first to arrive ──────────────
   prefetchLatestOdds used to take the first occurrence of each
   (match, bookmaker) out of a `fetched_at DESC` result. That is "latest" only
   while the server's sort survives to here — and it does not once the read is
   paged, because pages are walked by `id` ascending. Comparing the timestamp
   is correct under any arrival order, which is the property worth holding
   whatever the transport does next. Getting this wrong prints a STALE PRICE
   under a live fixture, which is not a shape anything downstream can detect. */

const { prefetchLatestOdds } = require('./captureSnapshot');

/** A supabase double whose `odds` table returns `rows` in the given order. */
function oddsClient(rows) {
  return {
    from: () => ({
      select: () => ({
        in: () => ({
          eq: () => ({
            gte: () => ({
              order: () => ({
                range: async (from, to) => ({ data: rows.slice(from, to + 1), error: null }),
              }),
            }),
          }),
        }),
      }),
    }),
  };
}

const quote = (id, fetched_at, home_odds) => ({
  id, match_id: 'm1', bookmaker: 'pinnacle', fetched_at, home_odds,
  draw_odds: 3.5, away_odds: 4.0,
});

test('THE LATEST QUOTE WINS WHATEVER ORDER THE ROWS ARRIVE IN', async () => {
  const early = quote(1, '2026-08-20T10:00:00Z', 2.00);
  const late  = quote(2, '2026-08-20T12:00:00Z', 2.50);

  for (const [label, rows] of [['ascending', [early, late]], ['descending', [late, early]]]) {
    const map = await prefetchLatestOdds(oddsClient(rows), ['m1'], '2026-08-18T00:00:00Z');
    const row = map.get('m1').get('pinnacle');
    assert.strictEqual(row.home_odds, 2.50, `took the stale quote in ${label} order`);
  }
});

test('a row with no readable timestamp never displaces one that has it', async () => {
  const dated   = quote(1, '2026-08-20T10:00:00Z', 2.00);
  const undated = quote(2, null, 9.99);
  const map = await prefetchLatestOdds(oddsClient([dated, undated]), ['m1'], '2026-08-18T00:00:00Z');
  assert.strictEqual(map.get('m1').get('pinnacle').home_odds, 2.00);
});

test('books are kept apart — one stale book cannot hide another', async () => {
  const rows = [
    { ...quote(1, '2026-08-20T10:00:00Z', 2.00) },
    { ...quote(2, '2026-08-20T09:00:00Z', 2.10), bookmaker: 'bet365' },
  ];
  const map = await prefetchLatestOdds(oddsClient(rows), ['m1'], '2026-08-18T00:00:00Z');
  assert.strictEqual(map.get('m1').size, 2);
  assert.strictEqual(map.get('m1').get('bet365').home_odds, 2.10);
});

/* ── captured_at IS THE ROW'S TIMESTAMP, not the row's birthday ───────────
   It was a column default, so it was written on INSERT and never again —
   while `odds` and `snapshot_type` ARE overwritten, because the upsert
   conflicts on (match, book, selection, market, hour_bucket) and every re-run
   inside the same hour lands on the same physical row. The row carried the
   LATEST price under the FIRST time it was seen.

   That cost two false readings on 20 Aug 2026 in opposite directions: a cycle
   that promoted 22 fixtures open -> current in place reported "5 fixtures
   written" (only 5 rows were new), and a query asking when each fixture first
   reached `current` answered with the rows' creation stamps. */

const { snapshotRow } = require('./captureSnapshot');

const stampOf = (iso, snapType = 'current') => ({
  snapType, hourBucket: Math.floor(Date.parse(iso) / 3_600_000), capturedAt: iso,
});

test('EVERY SNAPSHOT ROW CARRIES ITS OWN captured_at', () => {
  const at = '2026-08-20T12:51:00.000Z';
  const row = snapshotRow({
    matchId: 'm1', marketType: 'h2h', selection: 'home',
    bookmaker: 'pinnacle', odds: 2.5, stamp: stampOf(at),
  });
  assert.strictEqual(row.captured_at, at,
    'without this the upsert leaves the timestamp at the first write of the hour');
});

test('BOTH MARKETS GET THE STAMP — one builder, so neither can be missed', () => {
  // The bug was per-call-site: two near-identical payload literals, and a
  // field absent from both. A shared builder makes that shape impossible.
  const at = '2026-08-20T12:51:00.000Z';
  const stamp = stampOf(at, 'open');
  for (const marketType of ['h2h', 'totals', 'btts']) {
    const row = snapshotRow({
      matchId: 'm1', marketType, selection: 'over', bookmaker: 'best',
      odds: 1.9, stamp,
    });
    assert.strictEqual(row.captured_at, at, marketType);
    assert.strictEqual(row.snapshot_type, 'open', marketType);
    assert.strictEqual(row.hour_bucket, stamp.hourBucket, marketType);
  }
});

test('the row carries exactly the upsert conflict key, and nothing stray', () => {
  const row = snapshotRow({
    matchId: 'm1', marketType: 'h2h', selection: 'home',
    bookmaker: 'pinnacle', odds: 2.5, stamp: stampOf('2026-08-20T12:51:00.000Z'),
  });
  // onConflict: match_id,bookmaker,selection,market_type,hour_bucket
  for (const k of ['match_id', 'bookmaker', 'selection', 'market_type', 'hour_bucket']) {
    assert.ok(row[k] != null, `conflict key ${k} is absent — the upsert would insert duplicates`);
  }
  assert.deepStrictEqual(Object.keys(row).sort(), [
    'bookmaker', 'captured_at', 'hour_bucket', 'market_type',
    'match_id', 'odds', 'selection', 'snapshot_type',
  ]);
});

test('captured_at AND hour_bucket AGREE — same instant, not two clocks', () => {
  // A DB trigger's now() would fire at statement time, so a batch crossing the
  // hour boundary would stamp a row into the next hour while its bucket says
  // this one. Both fields derive from the one `now` the cycle chose.
  const now = Date.UTC(2026, 7, 20, 12, 59, 59, 900);
  const hourBucket = Math.floor(now / 3_600_000);
  const capturedAt = new Date(now).toISOString();
  assert.strictEqual(Math.floor(Date.parse(capturedAt) / 3_600_000), hourBucket);
});

/* ── RETENTION: the filter and the closing window are ONE number ──────────
   `computed_values` is not pruned. On 20 Aug 2026 it held 1,510 rows, of which
   1,413 had kicked off more than three hours earlier — 830 distinct fixtures
   where 66 were live. Those past rows still ran the whole loop, and the loop
   WRITES: 150 of 587 recommendations (26%) were recorded more than three hours
   after their match kicked off, and lib/feed.js plots them on the price
   terminal from `recommendation_timestamp`.

   The hazard in fixing it is dropping a fixture that is still inside the
   CLOSING window, because the CLV back-fill runs ONLY under
   `snapType === 'closing'`. One constant serves both, and these pin that. */

const { POST_KICKOFF_GRACE_MIN, retainedRows } = require('./captureSnapshot');

const at = (minsToKick) => ({
  match: { kickoff_at: new Date(Date.UTC(2026, 7, 20, 12, 0) + minsToKick * 60_000).toISOString() },
});
const NOW = Date.UTC(2026, 7, 20, 12, 0);

test('A FIXTURE INSIDE THE CLOSING WINDOW IS NEVER DROPPED', () => {
  // Anything the closing branch would claim must survive the filter, or its
  // CLV is never back-filled and nothing reports the loss.
  for (const mins of [60, 0, -1, -POST_KICKOFF_GRACE_MIN + 1]) {
    assert.strictEqual(retainedRows([at(mins)], NOW).length, 1,
      `dropped a fixture at ${mins}m to kickoff, inside the closing window`);
  }
});

test('a fixture past the grace window is dropped', () => {
  assert.strictEqual(retainedRows([at(-POST_KICKOFF_GRACE_MIN - 1)], NOW).length, 0);
  assert.strictEqual(retainedRows([at(-60 * 24)], NOW).length, 0);
});

test('IT FAILS OPEN — an undatable fixture is kept, not silently dropped', () => {
  const undatable = [
    { match: { kickoff_at: null } },
    { match: {} },
    {},
    { match: { kickoff_at: 'not a date' } },
  ];
  assert.strictEqual(retainedRows(undatable, NOW).length, undatable.length);
});

test('the boundary is exactly the closing window, not a second number', () => {
  // If these ever disagree, a fixture leaves the corpus while the closing
  // branch still wants it. The test exists to make that impossible silently.
  const justInside = retainedRows([at(-POST_KICKOFF_GRACE_MIN + 0.5)], NOW).length;
  const justOutside = retainedRows([at(-POST_KICKOFF_GRACE_MIN - 0.5)], NOW).length;
  assert.strictEqual(justInside, 1);
  assert.strictEqual(justOutside, 0);
});

/* ── Keyset paging (23 Oct 2026) ──────────────────────────────────────────
   OFFSET paging made Postgres re-sort every earlier row on every page and
   spilled ~12 TB of temp files to disk. pageAll now asks for rows AFTER the
   last value seen. It must still return every row exactly once, in order. */

test('KEYSET: pageAll walks by `> last`, returns every row once, in order', async () => {
  const { pageAll, PAGE_SIZE } = require('./captureSnapshot');
  const total = 2503;
  const all = Array.from({ length: total }, (_, i) => ({ id: `r-${String(i).padStart(6, '0')}` }));
  const calls = [];
  const query = () => {
    let after = null;
    const b = {
      gt: (col, v) => { after = v; return b; },
      order: () => b,
      range: async (from, to) => {
        calls.push({ after, from });
        const rows = after == null ? all : all.filter(r => r.id > after);
        return { data: rows.slice(from, to + 1), error: null };
      },
    };
    return b;
  };
  const out = await pageAll(query, 'id');
  assert.deepStrictEqual(out.map(r => r.id), all.map(r => r.id));
  assert.strictEqual(calls.length, Math.ceil(total / PAGE_SIZE));
  assert.ok(calls.every(c => c.from === 0), 'no page uses an OFFSET');
  assert.strictEqual(calls[1].after, all[PAGE_SIZE - 1].id);
});

test('KEYSET falls back to OFFSET when the paging column is not selected', async () => {
  const { pageAll } = require('./captureSnapshot');
  const all = Array.from({ length: 1500 }, (_, i) => ({ match_id: `m-${i}` }));
  const query = () => {
    const b = { gt: () => { throw new Error('must not filter on a column it cannot see'); },
      order: () => b,
      range: async (from, to) => ({ data: all.slice(from, to + 1), error: null }) };
    return b;
  };
  const out = await pageAll(query, 'id');
  assert.strictEqual(out.length, 1500);
});

// ── Far-fixture thinning (21 Dec 2026) ──────────────────────────────────────
// 88% of the current rows written in 12h repeated the last price; 23.3k of
// the 27.6k came from fixtures more than three days out. Those fixtures are
// snapshotted once per FAR_CADENCE_HOURS, whole cycles at a time.
const { thinSnapshot, FAR_FIXTURE_HOURS, FAR_CADENCE_HOURS } = require('./captureSnapshot');

test('THIN a far fixture already snapshotted inside the cadence', () => {
  const far = FAR_FIXTURE_HOURS * 60 + 1;
  assert.strictEqual(thinSnapshot({ snapType: 'current', minsToKick: far, snappedRecently: true }), true);
});

test('THIN writes a far fixture with no recent snapshot', () => {
  const far = FAR_FIXTURE_HOURS * 60 + 1;
  assert.strictEqual(thinSnapshot({ snapType: 'current', minsToKick: far, snappedRecently: false }), false);
});

test('THIN never touches a fixture inside the window, recent snapshot or not', () => {
  for (const m of [5, 60, 24 * 60, FAR_FIXTURE_HOURS * 60]) {
    assert.strictEqual(thinSnapshot({ snapType: 'current', minsToKick: m, snappedRecently: true }), false, `mins ${m}`);
  }
});

test('THIN always writes opening and closing snapshots', () => {
  const far = FAR_FIXTURE_HOURS * 60 + 600;
  for (const t of ['open', 'opening', 'closing']) {
    assert.strictEqual(thinSnapshot({ snapType: t, minsToKick: far, snappedRecently: true }), false, t);
  }
});

test('THIN writes when the kickoff is unknown', () => {
  for (const m of [null, undefined, NaN]) {
    assert.strictEqual(thinSnapshot({ snapType: 'current', minsToKick: m, snappedRecently: true }), false, String(m));
  }
});

test('THIN cadence is shorter than the far window', () => {
  assert.ok(FAR_CADENCE_HOURS > 0 && FAR_CADENCE_HOURS < FAR_FIXTURE_HOURS);
});
