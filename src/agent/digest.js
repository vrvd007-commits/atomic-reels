import { DAY_MS } from './util.js';
import { learningReport } from '../learn/lifecycle.js';
import { relScore, baselines, isMeasured } from '../learn/score.js';

const pct = x => `${Math.round(x * 100)}%`;
/**
 * Data for two different readers:
 *   analysis: the Insights analyst agent (what is happening, by format / element / hook / slot, experiments resolved)
 *   weekly:   the weekly report to Virren (plain numbers and the three things worth knowing)
 */
export function buildAnalysis({ store, registry, cfg, now = new Date(), days = 14 }) {
  const records = store.performance().videos;
  const base = baselines(records, { now });
  const rows = records.filter(r => isMeasured(r) && now - new Date(r.published_at) < days * DAY_MS).map(r => ({ ...r, score: relScore(r, base) }));
  const bucket = key => { const m = new Map(); for (const r of rows) for (const k of [].concat(key(r) ?? [])) { const a = m.get(k) || []; a.push(r.score); m.set(k, a); } return [...m].map(([k, a]) => ({ key: k, n: a.length, mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3) })).sort((a, b) => b.mean - a.mean); };
  const experiments = rows.filter(r => r.is_experiment).map(r => ({ experiment_id: r.experiment_id, hypothesis: r.hypothesis, format: r.format, score: +r.score.toFixed(3), verdict: r.score >= 0.1 ? 'supported' : r.score <= -0.1 ? 'not supported' : 'inconclusive', metrics: r.metrics }));
  const durBuckets = bucket(r => { const d = r.duration_sec || 0; return d < 15 ? '<15s' : d < 25 ? '15-25s' : d < 35 ? '25-35s' : '35s+'; });
  const hour = bucket(r => r.slot_id);
  return { window_days: days, measured: rows.length, by_format: bucket(r => r.format), by_hook_structure: bucket(r => r.hook_structure), by_design_element: bucket(r => r.design_elements), by_slot: hour, by_duration: durBuckets,
    experiments, format_lifecycle: learningReport({ registry, records, now }).formats, top: [...rows].sort((a, b) => b.score - a.score).slice(0, 3).map(r => ({ id: r.video_id, hook: r.hook, format: r.format, score: +r.score.toFixed(3) })),
    bottom: [...rows].sort((a, b) => a.score - b.score).slice(0, 3).map(r => ({ id: r.video_id, hook: r.hook, format: r.format, score: +r.score.toFixed(3) })),
    caution: rows.length < 20 ? `Only ${rows.length} measured Reels. Treat every pattern as a hunch, not a finding.` : null };
}

export function buildWeekly({ store, registry, cfg, now = new Date() }) {
  const slots = Object.values(store.slots()).filter(s => now - new Date(s.scheduledAt) < 7 * DAY_MS && new Date(s.scheduledAt) <= now);
  const count = st => slots.filter(s => s.status === st).length;
  const log = store.readJson('publish_log.json', []).filter(r => now - new Date(r.scheduled_at || r.published_at || 0) < 7 * DAY_MS);
  const perf = store.performance().videos.filter(v => isMeasured(v) && now - new Date(v.published_at) < 7 * DAY_MS);
  const sum = k => perf.reduce((a, v) => a + (v.metrics[k] || 0), 0);
  const analysis = buildAnalysis({ store, registry, cfg, now, days: 7 });
  const ledger = store.ledger().items.filter(i => now - new Date(i.renderedAt || i.scheduledAt) < 7 * DAY_MS);
  return {
    week_ending: now.toISOString().slice(0, 10),
    posted: count('PUBLISHED'), expected: slots.length, failed: count('FAILED'), missed: count('MISSED'),
    recovered_by_backup: log.filter(r => r.runner === 'github' && r.status === 'PUBLISHED').length,
    totals: { reach: sum('reach'), plays: sum('plays'), saves: sum('saves'), shares: sum('shares'), follows: sum('follows') },
    voice: { elevenlabs: ledger.filter(i => i.voice_engine === 'elevenlabs').length, fallback: ledger.filter(i => i.voice_engine && i.voice_engine !== 'elevenlabs').length },
    analysis: { top: analysis.top, bottom: analysis.bottom, experiments: analysis.experiments, caution: analysis.caution },
    formats: analysis.format_lifecycle.map(f => ({ id: f.id, status: f.status, n: f.n, mean: f.mean }))
  };
}
