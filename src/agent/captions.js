import { validateCaption } from '../core/rules.js';
import { aggregate } from '../learn/score.js';
import { DAY_MS } from './util.js';

const TAG = /#[\p{L}\p{N}_]+/gu;
const tagsOf = c => (c || '').match(TAG)?.map(t => t.toLowerCase()) || [];
const hookOf = c => (c || '').split('\n')[0].trim().toLowerCase();

/** Items whose caption can still be changed: planned or rendered, in the future, slot not yet being published. */
export function editableItems(store, now = new Date()) {
  return store.ledger().items.filter(i => {
    if (i.status === 'blocked' || i.status === 'published') return false;
    if (new Date(i.scheduledAt) <= now) return false;
    const s = store.getSlot(i.slot_key);
    return !s || s.status === 'PENDING';
  });
}

/** Everything the Captions agent needs: what to finish, what has worked, what to avoid repeating. */
export function captionBrief({ store, brand, cfg, offer = {}, now = new Date(), limit = 12 }) {
  const records = store.performance().videos;
  const agg = aggregate(records, { now });
  const tags = [...agg.entries()].filter(([k]) => k.startsWith('tag:')).map(([k, v]) => ({ tag: k.slice(4), uses: v.n, score: +v.shrunk.toFixed(3) })).sort((a, b) => b.score - a.score);
  const all = store.ledger().items;
  const recent = all.filter(i => i.caption && now - new Date(i.scheduledAt) < 14 * DAY_MS && i.status !== 'blocked').sort((a, b) => String(b.scheduledAt).localeCompare(String(a.scheduledAt))).slice(0, 30)
    .map(i => ({ slot_key: i.slot_key, hook: hookOf(i.caption), tags: tagsOf(i.caption) }));
  const todo = editableItems(store, now).filter(i => !i.caption_final).sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt))).slice(0, limit)
    .map(i => ({ slot_key: i.slot_key, scheduled_at: i.scheduledAt, slot_theme: cfg.slots.find(s => i.slot_key.endsWith(s.id))?.theme, subject: i.subject, subject_tag: i.subjectTag, format: i.format, hook: i.hook, script: i.script, draft_caption: i.caption, is_experiment: !!i.is_experiment, hypothesis: i.hypothesis }));
  return { rules: { ...brand.captionRules, site: brand.site, spelling: 'Australian English' }, ai_label: cfg.aiLabel !== false ? 'Applied automatically at publish; do not mention AI in captions unless the hook calls for it.' : 'off',
    offer, hashtag_performance: tags.slice(0, 40), hashtag_untested_note: 'Tags not listed here have no measured results yet. Mix proven tags with 1 untested tag so the system keeps learning.',
    recent_captions: recent, to_write: todo };
}

/**
 * Applies the agent's final captions. Each must pass the caption rules, have a unique hook (not used in the last 14 days),
 * not duplicate another caption, and the item must still be editable. One rejection never blocks the rest.
 */
export function applyCaptions({ store, brand, cfg, updates, now = new Date() }) {
  const accepted = [], rejected = [];
  const list = Array.isArray(updates) ? updates : updates.captions || [];
  const editable = new Map(editableItems(store, now).map(i => [i.slot_key, i]));
  const all = store.ledger().items;
  for (const u of list) {
    const problems = [];
    const item = editable.get(u.slot_key);
    if (!item) { rejected.push({ slot_key: u.slot_key, problems: ['slot not found, already past, blocked, or already being published'] }); continue; }
    const caption = String(u.caption || '').trim();
    problems.push(...validateCaption(caption, brand).problems);
    const others = all.filter(i => i.slot_key !== u.slot_key && i.caption && now - new Date(i.scheduledAt) < 14 * DAY_MS);
    if (others.some(o => o.caption.trim() === caption)) problems.push('identical to another recent caption');
    const h = hookOf(caption);
    if (h && others.some(o => hookOf(o.caption) === h)) problems.push('hook line was used in the last 14 days');
    if (new Set(tagsOf(caption)).size !== tagsOf(caption).length) problems.push('repeated hashtag');
    if (problems.filter(Boolean).length) { rejected.push({ slot_key: u.slot_key, problems: problems.filter(Boolean) }); continue; }
    store.updateLedgerItem(u.slot_key, { caption, hashtags: tagsOf(caption), caption_final: true, caption_updated_at: now.toISOString(), caption_notes: u.notes ? String(u.notes).slice(0, 300) : undefined });
    accepted.push(u.slot_key);
  }
  return { accepted, rejected };
}
