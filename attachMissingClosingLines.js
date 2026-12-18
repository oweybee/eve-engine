'use strict';

/**
 * Attach closing lines to settled picks that missed them.
 *
 * settle_match_signals() (migration 063) attaches the close AT SETTLE TIME and
 * has no fallback, so a pick that settled before captureClosingLines.js wrote
 * its line keeps a null CLV for ever. attach_missing_closing_lines()
 * (migration 087) fills those nulls from closing_lines. It only fills a null and
 * never revises a CLV already measured, so it is safe to run after every
 * capture. Service role only: execute is revoked from anon and authenticated.
 *
 *   node attachMissingClosingLines.js            fill the nulls
 *   node attachMissingClosingLines.js --dry-run  count what is missing, write nothing
 */

const { getClient } = require('./lib/supabaseClient');

const DRY_RUN = process.argv.includes('--dry-run') || process.env.DRY_RUN === '1';

async function countMissing(supabase) {
  const { count, error } = await supabase
    .from('value_signals')
    .select('id', { count: 'exact', head: true })
    .in('result', ['win', 'loss'])
    .is('no_vig_clv', null);
  if (error) throw new Error(`count failed: ${error.message}`);
  return count ?? 0;
}

async function main() {
  const supabase = getClient();
  const before = await countMissing(supabase);
  console.log(`[attach] settled picks with no de-vigged CLV: ${before}`);

  if (DRY_RUN) {
    console.log('[attach] dry run, nothing written');
    return;
  }

  const { data, error } = await supabase.rpc('attach_missing_closing_lines');
  if (error) throw new Error(`attach_missing_closing_lines failed: ${error.message}`);
  const row = Array.isArray(data) ? data[0] : data;
  const repaired = Number(row?.signals_repaired ?? 0);
  console.log(`[attach] picks given a closing line this run: ${repaired}`);

  const after = await countMissing(supabase);
  console.log(`[attach] settled picks still with no de-vigged CLV: ${after}`);
}

main().catch(err => {
  console.error(`::error::${err.message}`);
  process.exit(1);
});
