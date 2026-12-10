#!/usr/bin/env bash
# Render a built props video: bash scripts/propsVideo/render.sh <outdir> <final.mp4>
# Renders in 8-second chunks two at a time (a single pass runs out of memory),
# joins them, then adds the phonk bed synthesised to the same timeline.
set -euo pipefail
D=$(cd "$1" && pwd); OUT=$2; R=$(cd "$(dirname "$0")/../.." && pwd)/scripts/renderMotion.js
DUR=$(node -e "console.log(Math.ceil(require('$D/tl.json').duration))")
i=0; pids=()
for ((a=0; a<DUR; a+=8)); do
  b=$((a+8)); n=$(printf %02d $i)
  node "$R" "$D/film.json" "$D/part-$n.mp4" --range=$a,$b >/dev/null &
  pids+=($!); i=$((i+1))
  if (( ${#pids[@]} == 2 )); then wait "${pids[@]}"; pids=(); fi
done
wait
ls "$D"/part-*.mp4 | sort | sed "s/.*/file '&'/" > "$D/list.txt"
ffmpeg -v error -y -f concat -safe 0 -i "$D/list.txt" -c copy "$D/video.mp4"
python3 "$(dirname "$0")/music.py" "$D/tl.json" "$D/music.wav"
ffmpeg -v error -y -i "$D/video.mp4" -i "$D/music.wav" -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -shortest -movflags +faststart "$D/final.tmp.mp4"
mv "$D/final.tmp.mp4" "$OUT"
ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT"
