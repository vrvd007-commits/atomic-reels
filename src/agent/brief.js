import { waivedReasons } from '../core/waive.js';
import { daySchedule, localDate, addDays } from '../core/time.js';
import { learningReport } from '../learn/lifecycle.js';
import { chooseNext } from '../learn/policy.js';
import { relScore, baselines, isMeasured } from '../learn/score.js';

/**
 * Everything the Content agent needs in one JSON object: what happened, what is working, what to write next.
 * Pure function of state, so it is easy to test.
 */
export function buildBrief({ store, registry, cfg, offer, now = new Date(), horizonDays = 4, rng = Math.random }) {
  const records = store.performance().videos;
  const ledger = store.ledger().items;
  const today = localDate(now, cfg.timezone);
  const base = baselines(records, { now });

  const recent = records.filter(r => isMeasured(r)).sort((a, b) => String(b.published_at).localeCompare(String(a.published_at))).slice(0, 12)
    .map(r => ({ video_id: r.video_id, slot_key: r.slot_key, format: r.format, hook: r.hook, hook_structure: r.hook_structure, elements: r.design_elements, is_experiment: !!r.is_experiment, experiment_id: r.experiment_id, hypothesis: r.hypothesis, metrics: r.metrics, relative_score: +(relScore(r, base) ?? 0).toFixed(3) }));

  const needs = []; let lastFormat = null;
  for (let d = 0; d <= horizonDays; d++) {
    for (const slot of daySchedule(addDays(today, d), cfg)) {
      if (slot.scheduledAt <= now) continue;
      const have = ledger.find(i => i.slot_key === slot.key);
      if (have) { lastFormat = have.format; continue; }
      const sc = cfg.slots.find(s => s.id === slot.slotId);
      const role = sc.experiment ? 'experiment' : 'standard';
      needs.push({ slot_key: slot.key, slot_id: slot.slotId, scheduled_at: slot.scheduledAt.toISOString(), theme: sc.theme, role, duration_sec: sc.durationSec,
        suggestion: chooseNext({ registry, records, role, rng, now, lastFormat }) });
    }
  }
  // Nothing is ever blocked. Slots with a failed check still post; they are listed so the Content agent MAY improve them (resubmit before the render window).
  const blocked = ledger.filter(i => i.status !== 'published' && new Date(i.scheduledAt) > now && waivedReasons(i).length).map(i => ({ slot_key: i.slot_key, reason: `will post anyway; waived: ${waivedReasons(i).join('; ')}` }));
  const upcoming = ledger.filter(i => !['published'].includes(i.status) && new Date(i.scheduledAt) > now).map(i => ({ slot_key: i.slot_key, format: i.format, hook: i.hook, hook_structure: i.hook_structure, variant: i.visual_variant || i.params?.variant }));
  return { generated_at: now.toISOString(), today, offer, learning: learningReport({ registry, records, now }), recent, needs, upcoming, blocked,
    research: store.performance().research || null, // the Research agent's newest ideas: use the ones that fit, cite none as fact without evidence
    notes_from_previous_days: (store.performance().notes || []).slice(-20) };
}
