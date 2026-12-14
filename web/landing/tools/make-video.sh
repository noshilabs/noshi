#!/bin/bash
# The tour videos, from the real interface: the landing page's loop (../media/noshi-tour.mp4) and the files for
# sharing (../../media/noshi-webrings-1080p.mp4, -720p.mp4 and .gif, and noshi-explained-1080p.mp4 and -720p.mp4, the
# same tour after a short explainer of Litecoin and ordinals). Needs the interface built
# (apps/crash/ui: npm run build, or NOSHI_UI_DIST=<a build>), Google Chrome, ffmpeg, Python with Pillow and
# playwright-core (NI_PLAYWRIGHT=/path/to/index.mjs if it isn't installed here). Work files go to the folder given,
# default a temporary one; it holds a few thousand frames, so delete it after.
#   tools/make-video.sh [work folder]
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"; W="${1:-$(mktemp -d)}"; MEDIA="$HERE/../media"; SHARE="$HERE/../../media"
mkdir -p "$W/rec" "$W/stage" "$MEDIA" "$SHARE"

# 1. the tour, as frames with their times, then a steady 30 frames a second
node "$HERE/tour.mjs" "$W/rec"
python3 - "$W/rec" <<'PY'
import json, sys, os
d = sys.argv[1]; t = json.load(open(os.path.join(d, 'times.json'))); fr = t['frames']
if t.get('size') != [1440, 900]: sys.exit(f"tour.mjs recorded {t.get('size')}, not 1440×900")
with open(os.path.join(d, 'list.txt'), 'w') as f:
    for i, at in enumerate(fr):
        nxt = fr[i + 1] if i + 1 < len(fr) else t['end']
        f.write(f"file 'f{i:05d}.jpg'\nduration {max(nxt - at, 0.001):.4f}\n")
    f.write(f"file 'f{len(fr) - 1:05d}.jpg'\n")
PY
ffmpeg -y -loglevel error -f concat -safe 0 -i "$W/rec/list.txt" -vf "fps=30,format=yuv420p" -c:v libx264 -crf 16 -preset slow "$W/raw.mp4"
R="$W/raw.mp4"

# 2. the landing page's loop: the window's content only
ffmpeg -y -loglevel error -i "$R" -vf "scale=1280:800:flags=lanczos,format=yuv420p" -c:v libx264 -crf 27 -preset slow \
  -maxrate 2.4M -bufsize 4.8M -an -movflags +faststart "$MEDIA/noshi-tour.mp4"

# 3. the shareable cut: the window on the desktop, a caption per webring, the end card, timed from the tour's marks
#    (rec/times.json: home, demoscene, occult, games, end)
node "$HERE/stage.mjs" "$HERE/stage.html" "$W/stage"
python3 -c "
from PIL import Image, ImageDraw
m = Image.new('L', (1296, 810), 0); ImageDraw.Draw(m).rounded_rectangle((0, -20, 1295, 809), radius=12, fill=255); m.save('$W/stage/mask.png')"
eval "$(python3 - "$W/rec/times.json" <<'PY'
import json, sys
t = json.load(open(sys.argv[1])); at = {m['label']: m['t'] for m in t['marks']}
end = t['end'] + 1.6                      # the last frame is held while the end card comes in
spans = [('home', at['home'] + .2, at['demoscene'] - .5),
         ('demoscene', at['demoscene'] + 1.5, at['occult'] - .9),      # after Go anywhere has closed
         ('occult', at['occult'] + 1.5, at['games'] - .8),
         ('games', at['games'] + 1.6, at['end'] - .8)]
f = ['[1:v]tpad=stop_mode=clone:stop_duration=1.6,fps=30,scale=1296:810:flags=lanczos,format=rgba[v]',
     '[2:v]fps=30,format=gray[m]', '[v][m]alphamerge[vm]', '[0:v]fps=30,format=rgba[bg]', '[bg][vm]overlay=312:90:shortest=1[a]']
for i, (_, a, b) in enumerate(spans):
    f.append(f'[{3 + i}:v]fps=30,format=rgba,fade=t=in:st={a:.2f}:d=0.4:alpha=1,fade=t=out:st={b - .5:.2f}:d=0.5:alpha=1[c{i}]')
f.append(f'[7:v]fps=30,format=rgba,fade=t=in:st={at["end"] + .6:.2f}:d=0.8:alpha=1[e]')
f.append('[a][c0]overlay=0:0[a0];[a0][c1]overlay=0:0[a1];[a1][c2]overlay=0:0[a2];[a2][c3]overlay=0:0[a3];[a3][e]overlay=0:0,format=yuv420p[out]')
# the GIF: two seconds each of chrome, tunnel, sigil, scry, breachline and 2048
cuts = [at['demoscene'] + 1.7, at['demoscene'] + 5.5, at['occult'] + 1.6, at['occult'] + 6.2, at['games'] + 1.8, at['end'] - 3.2]
g = ''.join(f'[0:v]trim=start={c:.2f}:duration=2,setpts=PTS-STARTPTS[s{i}];' for i, c in enumerate(cuts))
g += '[s0][s1][s2][s3][s4][s5]concat=n=6:v=1[c];[c]fps=12,scale=640:400:flags=lanczos,split[a][b];[a]palettegen=max_colors=192:stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle'
print(f'D={end:.2f}'); print("FILTER='" + ';'.join(f) + "'"); print("GIF='" + g + "'")
PY
)"
G="$W/stage"
ffmpeg -y -loglevel error \
  -loop 1 -t $D -i "$G/bg.png" -i "$R" -loop 1 -t $D -i "$G/mask.png" \
  -loop 1 -t $D -i "$G/cap-home.png" -loop 1 -t $D -i "$G/cap-demoscene.png" -loop 1 -t $D -i "$G/cap-occult.png" \
  -loop 1 -t $D -i "$G/cap-games.png" -loop 1 -t $D -i "$G/end.png" \
  -filter_complex "$FILTER" -map "[out]" -t $D -r 30 -c:v libx264 -crf 20 -preset slow -profile:v high -movflags +faststart \
  "$SHARE/noshi-webrings-1080p.mp4"
ffmpeg -y -loglevel error -i "$SHARE/noshi-webrings-1080p.mp4" -vf scale=1280:720:flags=lanczos -c:v libx264 -crf 25 \
  -preset slow -maxrate 1.6M -bufsize 3.2M -movflags +faststart "$SHARE/noshi-webrings-720p.mp4"

# 4. the GIF, 640 wide, 12 frames a second
ffmpeg -y -loglevel error -i "$R" -filter_complex "$GIF" "$SHARE/noshi-webrings.gif"

# 5. the explained cut, for people new to Litecoin and ordinals: three seconds of noshi, the five beats of
#    explainer.html, then the tour from Go anywhere onwards (the shareable cut above, from its demoscene mark)
mkdir -p "$W/ex"
node "$HERE/explainer.mjs" "$HERE/explainer.html" "$W/ex"
ffmpeg -y -loglevel error -framerate 30 -i "$W/ex/e%05d.jpg" -c:v libx264 -crf 16 -preset slow -pix_fmt yuv420p "$W/explainer.mp4"
eval "$(python3 - "$W/rec/times.json" "$W/explainer.mp4" <<'PY'
import json, subprocess, sys
at = {m['label']: m['t'] for m in json.load(open(sys.argv[1]))['marks']}
ex = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', sys.argv[2]]))
head, x = 3.0, .5                          # the start page, then a half-second dissolve each way
print(f'HEAD={head}; FROM={at["demoscene"]:.2f}; X1={head - x:.2f}; X2={head - x + ex - x:.2f}')
PY
)"
C="$SHARE/noshi-webrings-1080p.mp4"
ffmpeg -y -loglevel error -i "$C" -i "$W/explainer.mp4" -ss "$FROM" -i "$C" -filter_complex "\
[0:v]trim=0:$HEAD,setpts=PTS-STARTPTS,fps=30,format=yuv420p[a];[1:v]fps=30,format=yuv420p[b];[2:v]setpts=PTS-STARTPTS,fps=30,format=yuv420p[c];\
[a][b]xfade=transition=fade:duration=0.5:offset=$X1[ab];[ab][c]xfade=transition=fade:duration=0.5:offset=$X2,format=yuv420p[out]" \
  -map "[out]" -r 30 -c:v libx264 -crf 20 -preset slow -profile:v high -movflags +faststart "$SHARE/noshi-explained-1080p.mp4"
ffmpeg -y -loglevel error -i "$SHARE/noshi-explained-1080p.mp4" -vf scale=1280:720:flags=lanczos -c:v libx264 -crf 25 \
  -preset slow -maxrate 1.6M -bufsize 3.2M -movflags +faststart "$SHARE/noshi-explained-720p.mp4"
# the explainer alone, for the landing page, 1280 wide
ffmpeg -y -loglevel error -i "$W/explainer.mp4" -vf "scale=1280:720:flags=lanczos,format=yuv420p" -c:v libx264 -crf 26 \
  -preset slow -an -movflags +faststart "$MEDIA/noshi-explainer.mp4"
ls -la "$MEDIA" "$SHARE"
