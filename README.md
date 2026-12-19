# atomic-reels

Autonomous Instagram Reels pipeline for @ai.atomic.academics (4 Reels a day, Australia/Melbourne).

## Status (v0.1, 18 Dec 2026)

Built and tested (44 automated tests):
- Core: Melbourne slot times (daylight saving safe), slot state machine, atomic state files, lease lock, anti-repetition, caption and experiment rules, maths-verified gate.
- Renderer: headless Chrome frame-stepping into FFmpeg, 1080x1920 / 30fps / H.264 / AAC, fonts and KaTeX bundled in `assets/`, spec checker, silence check.
- Voice: ElevenLabs API with cache, credit-problem detection, then local fallback voice (macOS `say`, Piper, espeak-ng), then music-and-captions only.
- Self-inventing formats: automated QA gate, scoring and learning engine, format registry and lifecycle (see `docs/FORMAT_SPEC.md`). One seed format (`whiteboard-solve`) and one format Claude invented from the spec alone (`countdown-trap`, now a trial format). There is no hand-built menu of formats.
- Meta publisher: container, poll, publish, retry policy, quota guard, token and rate-limit classification, crash-safe recovery that never double posts.

Not built yet:
- The Insights agent that pulls Instagram numbers into `performance_memory.json` (the learning engine reads it but nothing fills it yet).
- Word-level sync between narration and on-screen beats (visuals are paced from the total duration).
- Cloud runner (GitHub Actions, Cloudflare Worker and D1 lease, R2 hosting).
- Neo bootstrap script and launchd job.
- Content agent and Insights agent (scheduled Claude tasks), alerts, heartbeat.
- Real music, the chosen Australian voice id, Meta/Cloudflare/GitHub credentials.

## Commands

    npm install
    npm test
    node src/cli.js still 1.4 6 12     # design stills in out/
    node src/cli.js render-sample      # full sample Reel in out/sample/

Set `PIPER_MODEL` to a Piper `.onnx` voice to test the local fallback voice.
Set `CHROME_PATH` if Chrome is not in a standard location.

## Secrets (never commit)

ELEVENLABS_API_KEY, META_ACCESS_TOKEN, IG_USER_ID, META_API_VERSION (verify at setup), CLOUDFLARE_* and the alert webhook.
On the Mac these go in the Keychain; in GitHub they go in Actions secrets.

## Licensing notes

- Fonts (DM Sans, Archivo Black, Kalam) are SIL OFL. KaTeX is MIT.
- Music: add licensed tracks to `assets/music/` and record the licence in `assets/music/LICENCES.md`. Until then a placeholder tone bed is used, which must not go to production.
