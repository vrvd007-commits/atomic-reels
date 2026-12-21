# Doctor agent (to build Mon 21 Dec, between Design checker and Research agent)

Goal: when something breaks while Virren is overseas (22 Dec to 17 Jan), he gets ONE phone message that says
what broke, the specific cause, and the exact fix he can do from a phone. Not "API access blocked."

## Why it is needed
Today a failed Reel produced only "API access blocked." The runner stored the short text, not the Meta error
code/subcode, so the real cause could not be read afterwards.

## Step 1 (prerequisite): keep the full error
In publisher/publishSlot, on any Graph API failure save to publish_log: http status, error.code, error.error_subcode,
error.type, error.message, error.fbtrace_id, and which call failed (container create, status poll, publish).

## Step 2: the Doctor
- Runs on the Mac (launchd, has Keychain) every 30 min and straight after any FAILED/MISSED slot.
- The cloud Watchdog (every 3h) only checks that the Doctor/heartbeat is alive and says "Mac is down" if not.
- Reads: publish_log errors, tick.log tail, heartbeat, preflight output (worker, Instagram, quota, ElevenLabs credits, ffmpeg, disk, Chrome).
- Matches the evidence to a playbook (docs/PLAYBOOK.md): error code/subcode -> cause -> fix steps.
  Examples: expired/invalid Meta token, app permission or review change, publish quota hit, account restriction,
  ElevenLabs credits out, Worker/R2 down, Mac asleep or offline, disk full, Chrome/ffmpeg missing, caption already live (duplicate).
- Sends one push: WHAT broke / WHY (one line) / FIX (numbered, phone-doable) / whether it can wait until the next slot.
- Unknown error: says "unknown", includes the raw code, and does not guess.

## Safe auto-fixes (no approval needed)
Re-run a failed slot via scripts/repost-failed.mjs (duplicate-checked), restart the runner, clear stale lease.
Never: touch tokens/secrets, change how posts are published, or work around a Meta restriction.

## Phone-doable vs needs someone at home
Phone: refresh/replace Meta token in Keychain is NOT phone-doable; Meta dashboard checks, ElevenLabs top-up and
Cloudflare checks are. If the Mac must be rebooted or woken, the message says so plainly (someone at home).
