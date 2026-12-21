// Pulls Instagram's numbers for published Reels into performance_memory.json, then lets the lifecycle
// promote or retire formats. The metric names are CONFIG, because Meta renames them between API versions:
// verify them once with a real post during setup (`node src/cli.js insights-probe <media_id>`).
import { evaluateFormats } from '../learn/lifecycle.js';

export const DEFAULT_METRICS = {
  reach: 'reach', plays: 'views', shares: 'shares', saves: 'saved', likes: 'likes', comments: 'comments',
  follows: 'follows', avg_watch_ms: 'ig_reels_avg_watch_time', total_watch_ms: 'ig_reels_video_view_total_time'
};

export class InsightsCollector {
  constructor({ publisher, metrics = DEFAULT_METRICS }) { this.pub = publisher; this.metrics = metrics; }

  /** One request per metric, so a metric Meta has renamed or withheld loses only itself. */
  async fetchMetrics(mediaId) {
    const out = {}; const missing = []; let firstError = null;
    for (const [key, name] of Object.entries(this.metrics)) {
      try {
        const b = await this.pub.call('GET', `${mediaId}/insights`, { metric: name });
        const v = b.data?.[0]?.values?.[0]?.value ?? b.data?.[0]?.total_value?.value;
        if (typeof v === 'number') out[key] = v; else missing.push(key);
      } catch (e) { missing.push(key); firstError = firstError || String(e?.message || e).slice(0, 200); }
    }
    const m = {
      reach: out.reach ?? out.plays ?? 0, plays: out.plays ?? 0, shares: out.shares ?? 0, saves: out.saves ?? 0,
      likes: out.likes ?? 0, comments: out.comments ?? 0, follows: out.follows ?? 0,
      avg_watch_sec: out.avg_watch_ms != null ? out.avg_watch_ms / 1000 : (out.total_watch_ms != null && out.plays ? out.total_watch_ms / 1000 / out.plays : 0)
    };
    // Every metric failing means the connection itself is broken (token, permission, block), not a renamed metric.
    return { metrics: m, missing, failed: Object.keys(out).length === 0, error: firstError };
  }
}

const HOUR = 3600000;
/** Re-measure at about 24h and 72h, then freeze at 7 days. */
export function dueForMeasurement(rec, now) {
  const age = (now - new Date(rec.published_at)) / HOUR;
  if (age < 24) return false;
  const last = rec.metrics?.age_hours ?? 0;
  if (last >= 168) return false;
  return age >= 168 ? true : age >= 72 ? last < 72 : last < 24;
}

export async function collectAll({ store, collector, registry, cfg, now = new Date(), maxPerRun = 30 }) {
  const log = store.readJson('publish_log.json', []).filter(r => r.status === 'PUBLISHED' && r.ig_media_id);
  const ledger = store.ledger().items;
  const perf = store.performance();
  const byId = new Map(perf.videos.map(v => [v.video_id, v]));
  let measured = 0, failures = 0; const notes = [];
  for (const e of log) {
    if (measured >= maxPerRun) break;
    const item = ledger.find(i => i.slot_key === e.slot_key) || {};
    const rec = byId.get(e.ig_media_id) || {
      video_id: e.ig_media_id, slot_key: e.slot_key, slot_id: e.slot_id, format: e.format || item.format,
      hook_structure: e.hook_structure || item.hook_structure, design_elements: item.design_elements || [],
      is_experiment: !!e.is_experiment, experiment_id: e.experiment_id, published_at: e.published_at, hook: item.hook, hashtags: (item.caption || '').match(/#[\p{L}\p{N}_]+/gu)?.map(x => x.toLowerCase()) || [], caption_hook_len: (item.caption || '').split('\n')[0].length, caption_has_question: /\?/.test((item.caption || '').split('\n')[0]), duration_sec: item.durationSec || item.duration_sec || null, metrics: null
    };
    // Older runs saved failed reads as all-zero numbers marked as measured. Treat those as unmeasured so they are read again.
    if (rec.metrics && ['reach', 'plays', 'shares', 'saves', 'likes', 'comments', 'follows'].every(k => !rec.metrics[k])) rec.metrics = null;
    if (!dueForMeasurement(rec, now)) { byId.set(rec.video_id, rec); continue; }
    const { metrics, missing, failed, error } = await collector.fetchMetrics(e.ig_media_id);
    if (failed) {
      notes.push(`${e.ig_media_id}: Instagram returned no numbers at all (${error || 'unknown error'}). Not recorded; will retry.`);
      byId.set(rec.video_id, rec); failures++;
      if (failures >= 2) { notes.push('Stopped after 2 failed reads in a row. The Instagram token or permissions are probably wrong in this environment.'); break; }
      continue;
    }
    if (missing.length) notes.push(`${e.ig_media_id}: no ${missing.join(',')}`);
    rec.metrics = { ...metrics, age_hours: Math.round((now - new Date(rec.published_at)) / HOUR) };
    byId.set(rec.video_id, rec); measured++;
  }
  perf.videos = [...byId.values()];
  const changes = evaluateFormats({ registry, records: perf.videos, cfg: cfg.experiment, now });
  perf.notes = [...(perf.notes || []).slice(-50), ...notes.map(n => `${now.toISOString()} ${n}`), ...changes.map(c => `${now.toISOString()} format ${c.id} -> ${c.status}: ${c.reason}`)];
  store.savePerformance(perf);
  return { measured, failures, changes, notes };
}
