import { healthReport } from './health.js';

/**
 * The Doctor: turns "something is wrong" into "this is what, this is why, this is the fix".
 * Pure function of state, no model needed, so it still works when every cloud agent is down.
 * Every diagnosis: { code, level, what, why, fix[], phone, canWait, evidence }.
 *   phone: true when Virren can do the whole fix from a phone; false when someone must be at the Mac.
 */

const parseMeta = s => {
  const m = String(s || '').match(/HTTP (\S+) code (\S+) subcode (\S+) type (\S+) call (.+?) trace (\S+)\]/);
  return m ? { status: m[1], code: m[2] === '-' ? null : +m[2], subcode: m[3] === '-' ? null : +m[3], type: m[4], call: m[5], trace: m[6] } : {};
};

// Ordered: the first matching rule wins. `test` gets { text, meta }.
export const PLAYBOOK = [
  { code: 'IG_TOKEN', test: ({ text, meta }) => [190, 102, 463, 467].includes(meta.code) || /access token|session has expired|token problem/i.test(text),
    what: 'Instagram has rejected the login token the runner uses.', why: 'The Meta access token expired, was revoked, or the account password/permissions changed.',
    fix: ['Open developers.facebook.com on your phone, sign in, open the app, and generate a new long-lived token for @ai.atomic.academics.', 'The new token has to go into the Mac Keychain (service atomic-reels-META_ACCESS_TOKEN). That needs the Mac: ask someone at home to open it, or use remote access.', 'Then run: cd ~/atomic-reels && node scripts/repost-failed.mjs <slot-key> --go (the Doctor lists the keys).'], phone: false, canWait: false },
  { code: 'IG_API_BLOCKED', test: ({ text, meta }) => /api access blocked/i.test(text) || (meta.code === 200 && /block/i.test(text)),
    what: 'Instagram is blocking the app from posting ("API access blocked").', why: 'Meta has put a restriction on the app or the account: an app-level block, a missing publish permission, or an automated-behaviour flag. It is often temporary.',
    fix: ['On your phone open developers.facebook.com, open the app and look for a red restriction banner or a "Needs attention" notice. Read what it asks for.', 'Open Meta Business Suite (business.facebook.com) and check the Account quality / notifications for @ai.atomic.academics.', 'If it is only a temporary block, do nothing: the next slot tries again. If a banner asks you to confirm something, do that, then reply and ask Claude to re-run the failed slots.'], phone: true, canWait: true },
  { code: 'IG_RATE_LIMIT', test: ({ meta, text }) => [4, 17, 32, 613].includes(meta.code) || /rate limit/i.test(text),
    what: 'Instagram is rate-limiting the app.', why: 'Too many API calls in a short time. Meta lifts this by itself.', fix: ['Do nothing. The next slot tries again.'], phone: true, canWait: true },
  { code: 'IG_QUOTA', test: ({ meta, text }) => meta.subcode === 2207042 || /quota|daily publishing limit/i.test(text),
    what: 'The 24-hour Instagram publishing limit has been used.', why: 'Instagram allows a fixed number of API posts a day. A burst of retries can use them.', fix: ['Do nothing. It frees up within 24 hours and the next slots resume.'], phone: true, canWait: true },
  { code: 'IG_VIDEO_FETCH', test: ({ meta, text }) => [2207052, 2207003, 2207082, 2207076].includes(meta.subcode) || /could not (be )?(fetch|download)|media (uri|url)|container (error|expired|still processing)/i.test(text),
    what: 'Instagram could not fetch or process the video file.', why: 'The public video link is down, the file is not a format Instagram accepts, or Instagram timed out.',
    fix: ['Open the video link in your phone browser: your hub address followed by /reels/<slot-key>.mp4. If it will not play, the Cloudflare hub is the problem; check dash.cloudflare.com.', 'If it plays, it is usually temporary: ask Claude to re-run the slot.'], phone: true, canWait: true },
  { code: 'IG_ALREADY_LIVE', test: ({ text }) => /already (live|published)|duplicate/i.test(text),
    what: 'The Reel is already on Instagram.', why: 'A retry found the same caption already posted. Nothing is wrong.', fix: ['Do nothing.'], phone: true, canWait: true },
  { code: 'NO_INSIGHTS', test: ({ text }) => /have no numbers|read none of the Instagram numbers|every Instagram number at zero/i.test(text),
    what: 'The Insights job is not getting any Instagram numbers, so the agents cannot learn what works.', why: 'The daily Insights job runs on GitHub and uses its own copy of the Instagram token. That copy is missing, out of date, or lacks the insights permission.',
    fix: ['On your phone open github.com/vrvd007-commits/atomic-reels, then Settings, Secrets and variables, Actions. Check META_ACCESS_TOKEN and IG_USER_ID are listed and recently updated.', 'If not, update them from the Keychain value, then open Actions, insights, Run workflow once.'], phone: false, canWait: true },
  { code: 'WORKER_DOWN', test: ({ text }) => /state (read|write)|worker|HTTP 5\d\d|ENOTFOUND|ECONNREFUSED|fetch failed/i.test(text),
    what: 'The runner cannot reach the Cloudflare hub that stores the shared state.', why: 'The hub is down, the token changed, or the Mac has no internet.',
    fix: ['Check dash.cloudflare.com on your phone: is the worker "atomic-reels-hub" listed and healthy?', 'If it is, the Mac probably lost its internet: ask someone at home to check the wifi.'], phone: true, canWait: false },
  { code: 'VOICE_FAILED', test: ({ text }) => /elevenlabs|voice|credits|quota_exceeded/i.test(text),
    what: 'The ElevenLabs voice could not be made.', why: 'The credits ran out or the key is wrong. Reels still post, but in the backup voice, until this is fixed.',
    fix: ['Open elevenlabs.io on your phone and check the character balance under Usage. Top up or upgrade if it is empty.', 'The next render uses the proper voice again.'], phone: true, canWait: true },
  { code: 'RENDER_FAILED', test: ({ text }) => /render|ffmpeg|chrome|spec check|playwright/i.test(text),
    what: 'The video could not be rendered.', why: 'Chrome or FFmpeg failed on the Mac, or the design data was bad.', fix: ['Ask someone at home to restart the Mac (it restarts the runner by itself).', 'If it keeps happening, ask Claude to read the log and fix the design that failed.'], phone: false, canWait: true }
];

export function classifyError(error) {
  const text = String(error || '');
  const meta = parseMeta(text);
  const rule = PLAYBOOK.find(r => r.test({ text, meta }));
  if (rule) return { ...rule, meta };
  return { code: 'UNKNOWN', what: 'A post failed for a reason the Doctor does not know.', why: 'The error is not in the playbook. Not guessing.', fix: [`Forward this to Claude: ${text.slice(0, 220)}`], phone: true, canWait: true, meta };
}

export function diagnose({ store, cfg, now = new Date() }) {
  const out = [];
  const rep = healthReport({ store, cfg, now });
  const slots = Object.values(store.slots()).filter(s => ['FAILED', 'MISSED'].includes(s.status) && now - new Date(s.scheduledAt) < 36 * 3600000);
  const log = store.readJson('publish_log.json', []);
  // One diagnosis per distinct cause among failed slots, listing the slot keys.
  const byCode = new Map();
  for (const s of slots) {
    const fromLog = [...log].reverse().find(r => r.slot_key === s.key && r.error)?.error;
    const d = classifyError(s.error || fromLog);
    const cur = byCode.get(d.code) || { ...d, slots: [], evidence: String(s.error || fromLog || '').slice(0, 300) };
    cur.slots.push(s.key); byCode.set(d.code, cur);
  }
  for (const d of byCode.values()) out.push({ code: d.code, level: d.canWait ? 'warn' : 'urgent', what: d.what, why: d.why, fix: d.fix, phone: d.phone, canWait: d.canWait, slots: d.slots, evidence: d.evidence });
  for (const f of rep.findings) {
    if (['SLOT_FAILED', 'SLOT_MISSED'].includes(f.code)) continue; // covered above
    if (f.code === 'RUNNER_DOWN' || f.code === 'RUNNER_STALE') out.push({ code: f.code, level: f.level, what: /^github/.test(f.message) ? 'The GitHub backup runner has not checked in for hours.' : 'The Mac runner has stopped checking in.', why: /^github/.test(f.message) ? 'GitHub Actions has paused or is failing. Posting still works while the Mac is on; only the backup is affected.' : 'The Mac is off, asleep, offline or the runner crashed. Nothing posts while this lasts.', fix: /^github/.test(f.message) ? ['On your phone open github.com/vrvd007-commits/atomic-reels, tap Actions, then tick, and check the latest run.', 'If runs have stopped, open the workflow and tap Run workflow once.'] : ['Ask someone at home to check the Mac is on, plugged in, awake and on wifi, and to open Terminal and run: launchctl kickstart -k gui/$(id -u)/com.atomicacademics.reels', 'The backup runner on GitHub posts if the Mac is down for long.'], phone: false, canWait: false, slots: [], evidence: f.message });
    else if (f.code === 'VOICE_FALLBACK') out.push({ ...classifyError('elevenlabs'), level: 'warn', slots: [], evidence: f.message });
    else if (f.code === 'RUNWAY_LOW' || f.code === 'RUNWAY_THIN') out.push({ code: f.code, level: f.level, what: 'Not enough Reels are planned ahead.', why: 'The Content agent has not written new scripts, or its scheduled task is off.', fix: ['On your phone open claude.ai/code, go to Scheduled tasks and check the Content agent (05:30) ran and has the repository attached.', 'Ask Claude to fire it now.'], phone: true, canWait: f.level !== 'urgent', slots: [], evidence: f.message });
    else if (f.level !== 'ok') out.push({ code: f.code, level: f.level, what: f.message, why: 'See the health report.', fix: [f.fix || 'Ask Claude to look at the health report.'], phone: true, canWait: true, slots: [], evidence: f.message });
  }
  return { at: now.toISOString(), healthy: out.length === 0, diagnoses: out };
}

/** One short phone message per diagnosis. */
export function formatMessage(d) {
  const steps = d.fix.map((s, i) => `${i + 1}) ${s}`).join(' ');
  return `PROBLEM: ${d.what} WHY: ${d.why}${d.slots?.length ? ` AFFECTED: ${d.slots.join(', ')}.` : ''} FIX: ${steps} ${d.canWait ? 'Can wait.' : 'Do this soon.'} ${d.phone ? 'Doable from your phone.' : 'Needs someone at the Mac.'}`;
}
