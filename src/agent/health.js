import { DAY_MS } from './util.js';
import { waivedReasons } from '../core/waive.js';
import { daySchedule, localDate, addDays } from '../core/time.js';
import { relScore, baselines, isMeasured } from '../learn/score.js';

/**
 * Deterministic health report: everything the Watchdog agent needs to judge "is the system OK?".
 * Each finding has a level (ok | warn | urgent), a code, a message and, where there is one, a safe fix the agent may apply.
 */
export function healthReport({ store, cfg, now = new Date(), runwayWarnDays = 2, runwayUrgentDays = 0.75, staleRunnerMin = 60 }) {
  const f = [];
  const add = (level, code, message, fix = null) => f.push({ level, code, message, fix });
  const slots = Object.values(store.slots());
  const log = store.readJson('publish_log.json', []);
  const ledger = store.ledger().items;
  const hb = store.readJson('heartbeat.json', {});

  // Runners
  for (const [name, v] of Object.entries(hb)) {
    if (name.startsWith('_')) continue;
    const min = (now - new Date(v.at)) / 60000;
    // GitHub Actions cron is best effort and often runs only every 3 to 4 hours, so the backup runner gets a longer allowance than the Mac.
    const stale = name === 'github' ? Math.max(staleRunnerMin, 300) : staleRunnerMin;
    if (min > stale * 3) add('urgent', 'RUNNER_DOWN', `${name} runner silent for ${Math.round(min / 60)}h`);
    else if (min > stale) add('warn', 'RUNNER_STALE', `${name} runner silent for ${Math.round(min)} min`);
  }
  if (!Object.keys(hb).filter(k => !k.startsWith('_')).length) add('warn', 'NO_HEARTBEAT', 'no runner has ever checked in');

  // Posting outcomes in the last 48h
  const recent = slots.filter(s => (now - new Date(s.scheduledAt)) < 2 * DAY_MS && new Date(s.scheduledAt) <= now);
  for (const s of recent) {
    if (s.status === 'FAILED') add('urgent', 'SLOT_FAILED', `${s.key} failed: ${s.error || 'unknown'}`);
    else if (s.status === 'MISSED') add('urgent', 'SLOT_MISSED', `${s.key} was missed: ${s.error || ''}`);
    else if (!['PUBLISHED'].includes(s.status) && (now - new Date(s.scheduledAt)) > 2 * 3600000) add('urgent', 'SLOT_OVERDUE', `${s.key} is ${s.status} and more than 2h late`);
  }
  const posted = recent.filter(s => s.status === 'PUBLISHED').length;

  // Content runway: planned, unblocked, still-future items
  const future = ledger.filter(i => new Date(i.scheduledAt) > now);
  const perDay = daySchedule(addDays(localDate(now, cfg.timezone), 1), cfg).length || cfg.postsPerDay || 4;
  const runwayDays = future.length / perDay;
  if (runwayDays < runwayUrgentDays) add('urgent', 'RUNWAY_LOW', `only ${future.length} future Reels are planned (${runwayDays.toFixed(1)} days). The Content agent may not be running.`, 'fire the Content agent now');
  else if (runwayDays < runwayWarnDays) add('warn', 'RUNWAY_THIN', `${future.length} future Reels planned (${runwayDays.toFixed(1)} days)`, 'fire the Content agent');
  // Waived checks: a failed check never stops a Reel. They are listed here so you can see what was let through (posted or still to post).
  const waivedItems = ledger.filter(i => waivedReasons(i).length && (new Date(i.scheduledAt) > now || now - new Date(i.scheduledAt) < 2 * DAY_MS));
  if (waivedItems.length) add('warn', 'WAIVED_CHECKS', `${waivedItems.length} Reel(s) post despite a failed check: ${waivedItems.slice(0, 4).map(i => `${i.slot_key} (${waivedReasons(i).join('; ')})`).join(' | ')}`, 'no action needed to post; ask the Content agent to improve upcoming ones');
  const legacyBlocked = ledger.filter(i => i.status === 'blocked' && new Date(i.scheduledAt) > now);
  if (legacyBlocked.length) add('warn', 'BLOCKED_ITEMS', `${legacyBlocked.length} slot(s) still carry an old blocked mark (${legacyBlocked.slice(0, 3).map(b => b.slot_key).join(', ')}); the next runner pass releases them and they will post`);

  // Voice quality: how often did we fall back from ElevenLabs?
  const rendered = ledger.filter(i => i.voice_engine && now - new Date(i.renderedAt || i.scheduledAt) < 3 * DAY_MS);
  const fb = rendered.filter(i => i.voice_engine !== 'elevenlabs').length;
  if (rendered.length >= 3 && fb / rendered.length > 0.5) add('warn', 'VOICE_FALLBACK', `${fb} of the last ${rendered.length} Reels used the fallback voice. ElevenLabs credits may have run out or the key is wrong.`);

  // Errors repeating in the log
  const errs = log.filter(r => r.error && now - new Date(r.scheduled_at || r.published_at || 0) < DAY_MS);
  const byErr = {}; for (const e of errs) byErr[e.error.slice(0, 60)] = (byErr[e.error.slice(0, 60)] || 0) + 1;
  for (const [msg, n] of Object.entries(byErr)) if (n >= 3) add('warn', 'REPEATING_ERROR', `"${msg}" happened ${n} times in 24h`);

  // Measurement: published a while ago but no numbers
  const perf = store.performance().videos;
  const unmeasured = log.filter(r => r.status === 'PUBLISHED' && r.ig_media_id && now - new Date(r.published_at) > 2 * DAY_MS && !perf.find(v => v.video_id === r.ig_media_id && isMeasured(v)));
  if (unmeasured.length >= 3) add('warn', 'NO_INSIGHTS', `${unmeasured.length} Reels older than 2 days have no numbers. Check the Insights job and metric names.`);
  const allZero = perf.filter(v => v.metrics && (v.metrics.age_hours ?? 0) >= 24 && ['reach', 'plays', 'shares', 'saves', 'likes', 'comments', 'follows'].every(k => !v.metrics[k]));
  if (allZero.length >= 3) add('warn', 'NO_INSIGHTS', `${allZero.length} Reels have every Instagram number at zero. The Insights job has read none of the Instagram numbers; the token it uses is probably missing or wrong.`);

  // Account is declining sharply
  const b = baselines(perf, { now });
  const last = perf.filter(v => isMeasured(v)).sort((a, b2) => String(b2.published_at).localeCompare(String(a.published_at))).slice(0, 8);
  const scores = last.map(v => relScore(v, b)).filter(x => x != null);
  if (scores.length >= 6 && scores.reduce((a, c) => a + c, 0) / scores.length < -0.4) add('warn', 'SCORES_DOWN', 'the last 8 Reels average well below the usual level. Worth a look at what changed.');

  const level = f.some(x => x.level === 'urgent') ? 'urgent' : f.some(x => x.level === 'warn') ? 'warn' : 'ok';
  return { at: now.toISOString(), level, postedLast48h: posted, expectedLast48h: recent.length, runwayDays: +runwayDays.toFixed(1), findings: f };
}
