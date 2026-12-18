# Atomic Reels: setup checklist (you do these; Claude cannot create accounts or hold secrets)

Nothing below needs you to paste a key into a chat. Keys go into GitHub Secrets or the Mac Keychain only.

## A. Accounts (about 30 minutes)
1. **Instagram**: @atomicacademics must be a Professional (Business or Creator) account linked to a Facebook Page.
2. **Meta developer app**: developers.facebook.com, create an app, add "Instagram API", and generate a long-lived access token for the account. Note the Instagram user id. Prefer a token that does not expire for the trip.
3. **Cloudflare** (free): create an R2 bucket named `atomic-reels`, then deploy the Worker in `cloud/worker`:
   `cd cloud/worker && npx wrangler deploy && npx wrangler secret put WORKER_TOKEN` (make up a long random token).
   Optional but recommended: attach a custom domain such as `reels.atomicacademics.com.au` so Instagram fetches from a stable address.
4. **GitHub**: create a PRIVATE repo, push this folder, then add repository secrets:
   `WORKER_URL, WORKER_TOKEN, PUBLIC_VIDEO_BASE, META_ACCESS_TOKEN, IG_USER_ID, ELEVENLABS_API_KEY, ALERT_URL`.
5. **Alerts**: install the free ntfy app on your phone, pick a private topic name, and set `ALERT_URL` to `https://ntfy.sh/<your-topic>`.
6. **ElevenLabs**: free key for the proof. Subscribe (Starter) only after the proof post works.

## B. The Mac (Neo)
`bash neo/bootstrap.sh` does everything: tools, keep-awake settings, Keychain secrets, 5-minute background job.
Leave it plugged in, lid open or on a stand, and connected to Wi-Fi while you are away.

## C. Proof before you rely on it
1. `DRY_RUN=1 node src/runner.js tick` posts nothing and shows what would happen.
2. One real post from the Neo, checked on Instagram.
3. Turn the Mac off for an hour on purpose: the GitHub runner should take over and you should get one alert.

## D. Known unknowns (not tested against the real services yet)
- Meta Graph API calls and the Insights metric names (`config` lists them; the first real run will show which ones the API rejects).
- Real ElevenLabs audio and an Australian voice id.
- Licensed music file and its licence record.

## Added in v0.6
- AI label: `config/slots.json` has `aiLabel: true`. Every Reel is created with `is_ai_generated=true`. Set it to `false` to turn off.
- First-week ramp: `ramp` in `config/slots.json`. For 7 days from `launchAt` only S2 (12:30) and S4 (19:30) post. Change `ramp.slots` or `ramp.days` as you like.
- Hashtags: 3 to 5 per post (Instagram's cap). The Captions agent (`docs/agents/captions-agent.md`, daily about 06:00) writes final captions and picks tags from measured results.
