'use strict';
/**
 * scripts/renderMotion.js — render one lib/discordMotion film to MP4.
 *
 *   node scripts/renderMotion.js <film.json> <out.mp4> [--stills=1.0,4.5,11]
 *
 * film.json: { "kind": "trends"|"movers"|"edge", "data": ..., "opts": ... }
 * Frames are drawn one at a time and piped to ffmpeg as PNG (H.264, 30 fps,
 * yuv420p, faststart, no audio track): the format X accepts for a feed video.
 * Written to a temporary name and renamed only when ffmpeg exits 0.
 */
const fs = require('fs');
const { spawn } = require('child_process');
const M = require('../lib/discordMotion');
const { propsFilm } = require('../lib/discordPropsMotion');
const { propsTikTok } = require('../lib/tiktokPropsMotion');

const [spec, out, ...flags] = process.argv.slice(2);
const film = JSON.parse(fs.readFileSync(spec, 'utf8'));
const make = { trends: M.trendsFilm, movers: M.moversFilm, edge: M.edgeFilm, props: propsFilm, 'props-tiktok': propsTikTok }[film.kind];
if (!make) throw new Error(`unknown film kind ${film.kind}`);
const f = make(film.data, film.opts ?? {});
if (!f) { console.log('nothing to film'); process.exit(0); }

(async () => {
  const stills = flags.find(x => x.startsWith('--stills='));
  if (stills) {
    for (const s of stills.slice(9).split(',').map(Number)) {
      fs.writeFileSync(out.replace(/\.mp4$/, `-${s}s.png`), await M.renderFrame(f.frameAt(s), f.size));
    }
    return;
  }
  const tmp = out.replace(/\.mp4$/, '.part.mp4');
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(M.FPS), '-i', '-',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp],
  { stdio: ['pipe', 'inherit', 'inherit'] });
  // --range=a,b renders seconds [a, b) only, so a long film can be drawn in
  // parts and joined with the concat demuxer (each part is a fresh process).
  const range = flags.find(x => x.startsWith('--range='));
  const [a, b] = range ? range.slice(8).split(',').map(Number) : [0, f.duration];
  const first = Math.round(a * M.FPS), last = Math.min(Math.round(b * M.FPS), Math.round(f.duration * M.FPS));
  const n = last - first;
  for (let i = first; i < last; i++) {
    const png = await M.renderFrame(f.frameAt(i / M.FPS), f.size);
    if (!ff.stdin.write(png)) await new Promise(r => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  ff.on('close', code => {
    if (code !== 0) { console.error(`ffmpeg exited ${code}`); process.exit(1); }
    fs.renameSync(tmp, out);
    console.log(`${out}: ${n} frames`);
  });
})().catch(e => { console.error(e); process.exit(1); });
