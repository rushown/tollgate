# Demo video

**File:** `media/tollgate-demo-narrated.mp4` (3:49, 1920×1080, 30 fps, H.264 + AAC, −16 LUFS, captions burned in;
`media/tollgate-demo-narrated.srt` is the same captions as a separate file for YouTube).
Narration: Kokoro-82M TTS (voice `am_michael`), generated locally.

## Requirements it is built to meet

We couldn't open the DoraHacks rules page (it shows a bot check to scripts), so **check the hackathon page and
adjust if it says otherwise**. The video was built against the usual DoraHacks/HashKey demo expectations:

| Requirement | This video |
|---|---|
| Short: ≤ 5 min (3 min ideal) | 3:49 |
| Public link (YouTube unlisted or public, or Loom) | upload `media/tollgate-demo-narrated.mp4`, add the `.srt` as captions |
| English, clear audio, readable on a laptop | narrated + burned-in captions, 1080p, dashboard zoomed 130% |
| Shows the **working product**, not just slides | 75 s of the live dashboard: 2 real purchases, a cap refusal, the pause switch |
| Explains the problem and how it works | problem slide + 2 flow slides (402 → checks → HSP mandate → settle → verify) |
| Shows the **institutional RFQ** flow | scene `s04r`: mocked RFQ + dealer quotes, real HSP settlement on accept |
| Shows **HSP** usage (Track 2) | flow slides + live HSP Agentic Payment steps in the dashboard |
| Shows the **HSK Chain contract** | AgentSpendPolicy slide with address; on-chain policy check in every purchase |
| **Mainnet** deployment (required for prizes) | **not yet**: the slide shows the testnet address. Re-render after go-live (below) |
| Honest about what is live | narration says HSP is a local stand-in on forked chains in this recording |

## Re-render (e.g. after the mainnet deploy)

```bash
scripts/video/make.sh 0xYourMainnetPolicyAddress "HSK Chain mainnet (chain 177)"
```

That regenerates the slides, re-records the dashboard on a fresh rehearsal stack (cached narration is reused),
and overwrites `media/tollgate-demo-narrated.mp4`. To change the words, edit `scripts/video/scenes.json` (the
narration regenerates automatically, ~15 min on CPU). For a mainnet-era video it's worth adding one line to
scene `s10` with the real mainnet payment tx and showing it on hashkey.blockscout.com.

Files: `scenes.json` (script), `slides.html`, `tts.mjs` (Kokoro), `record_dash.py` (Playwright clicks the real
dashboard), `build.py` (timing, captions, ffmpeg), `stack.sh` (rehearsal stack), `make.sh` (all of it).
