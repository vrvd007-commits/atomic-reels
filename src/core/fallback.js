// Safe fallback Reels: so a slot is never empty. See config/fallback_reels.json and docs/POSTING_RULES.md.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../render/engine.js';
import { videoHash } from './rules.js';
import { cardTrapData } from '../agent/design.js';
import { runMathChecks } from '../agent/mathcheck.js';

const VARIANTS = ['dark', 'blue', 'clean'];
const DAY = 86400000;
let bank = null;
export function fallbackBank() { return bank ||= JSON.parse(fs.readFileSync(path.join(ROOT, 'config/fallback_reels.json'), 'utf8')).reels; }
const hashStr = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

/** Look and sound of the neighbours of a slot, so the fallback does not repeat them. */
function neighbours(items, key, scheduledAt) {
  const others = items.filter(i => i.slot_key !== key && i.status !== 'blocked').sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)));
  const t = new Date(scheduledAt);
  return { prev: [...others].reverse().find(i => new Date(i.scheduledAt) < t), next: others.find(i => new Date(i.scheduledAt) > t) };
}

/** Dresses an item that has a usable `lesson` as a card-trap, or returns null. Used when a script exists but no design was supplied. */
export function designFromLesson(item, { store, cfg, registry }) {
  const f = registry?.get('card-trap');
  if (registry && !(f && ['active', 'trial'].includes(f.status))) return null;
  const data = cardTrapData(item);
  if (!data) return null;
  const { prev } = neighbours(store.ledger().items, item.slot_key, item.scheduledAt);
  const last = prev?.params?.variant;
  const choices = VARIANTS.filter(v => v !== last);
  const variant = choices[hashStr(item.slot_key) % choices.length];
  const out = { ...item, format: 'card-trap', params: { ...(item.params || {}), variant }, data, cta: item.cta || { headline: 'Free weekly study email', sub: 'atomicacademics.com.au/study' }, design_by: 'posting-fallback', designed_at: new Date().toISOString(), design_notes: 'Dressed straight from the script lesson so the slot could post.', status: 'planned' };
  const slotCfg = cfg.slots.find(s => item.slot_key.endsWith(s.id));
  if (slotCfg?.experiment) {
    out.is_experiment = true; out.visual_variant = variant;
    out.experiment_id = out.experiment_id || `Fallback-${hashStr(item.slot_key) % 1000}-AI-${Number(item.slot_key.slice(8, 10)) || 1}`;
    out.hypothesis = out.hypothesis || 'A plain study-habit card will hold viewers as well as the usual experiment looks.';
  }
  delete out.video_hash; out.video_hash = videoHash(out);
  return out;
}

/**
 * Builds a complete, designed, ready-to-render item for a slot that has no usable script.
 * Picks a bank entry whose hook was not used in the last 14 days, whose hook structure differs from the neighbours,
 * and (for maths entries) whose answers pass SymPy right now. Never returns anything with unverified maths.
 */
export async function buildFallback({ slotKey, scheduledAt, store, cfg, registry = null, now = new Date(), mathRunner = runMathChecks, reason = '' }) {
  const items = store.ledger().items;
  const recentHooks = new Set(items.filter(i => i.slot_key !== slotKey && Math.abs(new Date(i.scheduledAt) - new Date(scheduledAt)) < 14 * DAY && i.hook).map(i => i.hook.trim().toLowerCase()));
  const recentIds = new Set(items.filter(i => i.slot_key !== slotKey && i.fallback_id && Math.abs(new Date(i.scheduledAt) - new Date(scheduledAt)) < 14 * DAY).map(i => i.fallback_id));
  const { prev, next } = neighbours(items, slotKey, scheduledAt);
  const avoid = new Set([prev?.hook_structure, next?.hook_structure].filter(Boolean));
  const all = fallbackBank();
  const start = hashStr(slotKey) % all.length;
  const rotated = [...all.slice(start), ...all.slice(0, start)];
  const tiers = [
    rotated.filter(r => !recentHooks.has(r.hook.toLowerCase()) && !recentIds.has(r.id) && !avoid.has(r.hook_structure)),
    rotated.filter(r => !recentHooks.has(r.hook.toLowerCase()) && !recentIds.has(r.id)),
    rotated.filter(r => !r.hasMaths) // last resort: repeating a study habit beats an empty slot
  ];
  for (const tier of tiers) {
    for (const r of tier) {
      let mathsVerified;
      if (r.hasMaths) { const v = await mathRunner(r.mathChecks || []); if (!v.ok) continue; mathsVerified = true; }
      const base = { slot_key: slotKey, subject: r.subject, subjectTag: r.subjectTag, hook: r.hook, hook_structure: r.hook_structure, script: r.script, caption: r.caption, lesson: r.lesson, hasMaths: r.hasMaths, ...(r.hasMaths ? { mathChecks: r.mathChecks, mathsVerified } : {}), scheduledAt: new Date(scheduledAt).toISOString(), fallback_id: r.id, fallback_reason: reason, planned_at: now.toISOString(), status: 'scripted' };
      const dressed = designFromLesson(base, { store, cfg, registry });
      if (dressed) return dressed;
    }
  }
  return null;
}
