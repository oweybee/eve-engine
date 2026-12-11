// Turn the props_video.sql result into a render spec and a music timeline.
//   node scripts/propsVideo/build.js <data.json> <theme dark|light|green> "<Friday 11 December>" <outdir>
// data.json is the SQL's `data` object, after the desk has removed any player
// the availability check ruled out. Keeps the top 4 rows per line.
const fs = require('fs'), path = require('path');
const { timeline } = require('../../lib/tiktokPropsMotion');
const [, , dataPath, theme, date, outDir] = process.argv;
const d = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const pages = (d.pages ?? []).map(p => ({ ...p,
  lines: Object.fromEntries(Object.entries(p.lines).map(([l, rows]) => [l, rows.slice(0, 4).map(r => r.slice(0, 5))])
    .filter(([, rows]) => rows.length)) })).filter(p => Object.keys(p.lines).length);
if (pages.length < 4) { console.error(`only ${pages.length} stat pages, need 4`); process.exit(2); }
const kits = d.kits ?? {};
const { kitFor } = require('../../lib/discordCards');
const clubs = [...new Set(pages.flatMap(p => Object.values(p.lines).flat().map(r => r[1])))];
const grey = clubs.filter(c => kitFor(c, kits[c])[1] === '#303439');
if (grey.length) {
  console.error(`no kit colours for: ${grey.join(', ')}. Add {"primary":"rrggbb","number":"rrggbb"} for each to data.kits (shirt, then shorts or trim) from a checked source, and run again.`);
  process.exit(3);
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'film.json'), JSON.stringify({ kind: 'props-tiktok', data: pages,
  opts: { fixtures: d.fixtures, date, theme, kits } }));
const tl = timeline(pages);
fs.writeFileSync(path.join(outDir, 'tl.json'), JSON.stringify(tl));
console.log(JSON.stringify({ pages: pages.length, duration: tl.duration, clubs: clubs.length }));
