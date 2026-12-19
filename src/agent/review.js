// The Claude checking agents' hand-in point. A checking agent reads what the previous step produced, judges it, and records a
// verdict here. Code checkers (src/agent/checks.js) have already enforced the hard rules; reviewers judge what code cannot
// (is the explanation correct and clear, does the look suit the lesson, is the colour readable).
//   script review: fail -> the item is blocked with the reasons, so the Content agent sees the need again and rewrites it.
//   design review: fail -> the item goes back to 'scripted' with the reasons, so the Design agent dresses it again.
import { scriptedItems } from './design.js';

const STAGES = ['script', 'design'];

/** What a checking agent needs: the items to review, with everything the previous step produced. */
export function reviewBrief({ store, stage, cfg, now = new Date() }) {
  if (!STAGES.includes(stage)) throw new Error(`stage must be one of ${STAGES.join(', ')}`);
  const pick = i => new Date(i.scheduledAt) > now && !['published', 'blocked'].includes(i.status) && !i.reviews?.[stage];
  const items = store.ledger().items.filter(pick).filter(i => (stage === 'script' ? true : i.status === 'planned' && !i.videoUrl))
    .sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)));
  return {
    stage, generated_at: now.toISOString(), to_review: items.map(i => stage === 'script'
      ? { slot_key: i.slot_key, subject: i.subject, hook: i.hook, script: i.script, caption: i.caption, lesson: i.lesson, hasMaths: !!i.hasMaths, mathsVerified: !!i.mathsVerified, problemLatex: i.problemLatex, steps: i.steps }
      : { slot_key: i.slot_key, role: cfg.slots.find(s => i.slot_key.endsWith(s.id))?.experiment ? 'experiment' : 'standard', format: i.format, variant: i.params?.variant, data: i.data, script: i.script, hook: i.hook, design_notes: i.design_notes, design_by: i.design_by, hypothesis: i.hypothesis }),
    still_waiting_for_a_design: stage === 'design' ? scriptedItems(store, now).map(i => i.slot_key) : undefined
  };
}

/** verdicts: [{slot_key, verdict:'pass'|'fail', issues:[string], notes?}]. Returns what changed. */
export function applyReviews({ store, stage, verdicts, now = new Date() }) {
  if (!STAGES.includes(stage)) throw new Error(`stage must be one of ${STAGES.join(', ')}`);
  const passed = [], sent_back = [], rejected = [];
  for (const v of Array.isArray(verdicts) ? verdicts : verdicts.verdicts || []) {
    const item = store.ledger().items.find(i => i.slot_key === v.slot_key);
    if (!item) { rejected.push({ slot_key: v.slot_key, problems: ['no such slot'] }); continue; }
    if (item.status === 'published' || new Date(item.scheduledAt) <= now || item.videoUrl) { rejected.push({ slot_key: v.slot_key, problems: ['too late to change; it is already rendered, posted or due'] }); continue; }
    if (!['pass', 'fail'].includes(v.verdict)) { rejected.push({ slot_key: v.slot_key, problems: ['verdict must be pass or fail'] }); continue; }
    const issues = (v.issues || []).map(String).filter(Boolean).slice(0, 8);
    if (v.verdict === 'fail' && !issues.length) { rejected.push({ slot_key: v.slot_key, problems: ['a fail needs at least one specific issue'] }); continue; }
    const rec = { verdict: v.verdict, issues, notes: v.notes ? String(v.notes).slice(0, 300) : undefined, at: now.toISOString() };
    const reviews = { ...(item.reviews || {}), [stage]: rec };
    if (v.verdict === 'pass') { store.updateLedgerItem(item.slot_key, { reviews }); passed.push(item.slot_key); continue; }
    if (stage === 'script') store.updateLedgerItem(item.slot_key, { reviews, status: 'blocked', blockedReason: `script review failed: ${issues.join('; ')}` });
    else {
      const cleared = { format: null, params: null, data: null, palette: null, video_hash: null, is_experiment: null, experiment_id: null, hypothesis: null, visual_variant: null, design_by: null, designed_at: null };
      store.updateLedgerItem(item.slot_key, { ...cleared, reviews: { ...reviews, design: rec }, status: 'scripted', design_feedback: issues }); }
    sent_back.push({ slot_key: item.slot_key, stage, issues });
  }
  return { passed, sent_back, rejected };
}
