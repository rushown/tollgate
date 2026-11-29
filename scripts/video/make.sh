#!/usr/bin/env bash
# Build the narrated demo video end to end:
#   Kokoro TTS narration -> slides -> live dashboard recording (rehearsal stack) -> captions -> media/tollgate-demo-narrated.mp4
# Usage: scripts/video/make.sh [policy-address] [network-label]
#   e.g. scripts/video/make.sh 0xABC… "HSK Chain mainnet (chain 177)"
# Needs: node 22, ffmpeg (libass), python3 + playwright, google-chrome, anvil, cast. First run downloads the
# Kokoro model (~90 MB). Re-recording needs ports 18545/18546/18787/18788/18799 free.
set -euo pipefail
V=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$V/../.." && pwd); cd "$V"
ADDR=${1:-$(grep -E '^SPEND_POLICY_ADDRESS=' "$ROOT/.env" | cut -d= -f2 | sed 's/[[:space:]]*#.*//')}
NET=${2:-"HSK Chain testnet (chain 133)"}
VOICE=${VOICE:-am_michael}; TEMPO=${TEMPO:-1.12}

[ -d node_modules/kokoro-js ] || ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm install --no-audit --no-fund --onnxruntime-node-install-cuda=skip

# 1. narration (cached: delete audio_raw/ after editing scenes.json)
if [ ! -f audio_raw/s11.wav ] || [ scenes.json -nt audio_raw/s11.wav ]; then node tts.mjs scenes.json audio_raw "$VOICE"; fi
rm -rf audio; mkdir audio
for f in audio_raw/*.wav; do ffmpeg -v error -y -i "$f" -af "atempo=$TEMPO" "audio/$(basename "$f")"; done

# 2. slides
mkdir -p slides; python3 shoot_slides.py "$ADDR" "$NET"

# 3. stack (fresh state, daily cap 0.17 so the 4th purchase is refused on camera) + 4. record + assemble
rm -rf stackw; mkdir -p stackw
(BUYER_MAX_PER_DAY=0.17 exec ./stack.sh "$V/stackw") > stack.out 2>&1 & SP=$!
stop() { kill "$SP" 2>/dev/null || true; sleep 2; for p in 18545 18546 18787 18788 18799; do fuser -k "$p/tcp" 2>/dev/null || true; done; }
trap stop EXIT
until grep -q "STACK READY" stack.out; do kill -0 "$SP" 2>/dev/null || { cat stack.out; exit 1; }; sleep 1; done
python3 build.py

cp tollgate-demo.mp4 "$ROOT/media/tollgate-demo-narrated.mp4"
cp tollgate-demo.srt "$ROOT/media/tollgate-demo-narrated.srt"
echo "done -> media/tollgate-demo-narrated.mp4 (+ .srt)"
