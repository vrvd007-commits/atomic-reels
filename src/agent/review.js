// The Claude checking agents' hand-in point. A checking agent reads what the previous step produced, judges it, and records a
// verdict here. Reviewers REPORT problems; they have NO VETO (docs/POSTING_RULES.md). A failed review never blocks a post.
//   script review: fail -> the code auto-fixes once (the newsletter closing line, the caption address). Whatever it cannot fix
//                  is recorded as a waived check: the Reel posts anyway and the phone alert and health report name it.
//   design review: fail -> the first time the item goes back to 'scripted' for the Design agent to redo (the posting fallback dresses
//                  it if nobody does). A second fail is waived: the Reel keeps its design and posts.
import { scriptedItems } from './design.js';
import { fixOnce, addWaived } from '../core/waive.js';
import { videoHash } from '../core/rules.js';

const STAGES = ['script', 'design'];

/** What a checking agent needs: the items to review, with everything the previous step produced. */
export function reviewBrief({ store, stage, cfg, now = new Date() }) {
  if (!STAGES.includes(stage)) throw new Error(`stage must be one of ${STAGES.join(', ')}`);
  const pick = i => new Date(i.scheduledAt) > now && i.status !== 'published' && !i.reviews?.[stage];
  const items = store.ledger().items.filter(pick).filter(i => (stage === 'script' ? true : i.status === 'planned' && !i.videoUrl))
    .sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)));
  return {
    stage, generated_at: now.toISOString(), to_review: items.map(i => stage === 'script'
      ? { slot_key: i.slot_key, subject: i.subject, hook: i.hook, script: i.script, caption: i.caption, lesson: i.lesson, hasMaths: !!i.hasMaths, mathsVerified: !!i.mathsVerified, problemLatex: i.problemLatex, steps: i.steps }
      : { slot_key: i.slot_key, role: cfg.slots.find(s => i.slot_key.endsWith(s.id))?.experiment ? 'experiment' : 'standard', format: i.format, variant: i.params?.variant, data: i.data, script: i.script, hook: i.hook, design_notes: i.design_notes, design_by: i.design_by, hypothesis: i.hypothesis }),
    still_waiting_for_a_design: stage === 'design' ? scriptedItems(store, now).map(i => i.slot_key) : undefined
  };
}

/** A reviewer's issue that the newsletter auto-fix resolves (matched by what the issue is about, not by exact words). */
const NEWSLETTER_ISSUE = /newsletter|closing line|final sentence|atomicacademics/i;

/**
 * verdicts: [{slot_key, verdict:'pass'|'fail', issues:[string], notes?}]. Returns what changed.
 * `brand` and `cfg` let a failed script review auto-fix once; without them the failure is only recorded and waived.
 */
export function applyReviews({ store, stage, verdicts, brand = null, cfg = null, now = new Date() }) {
  if (!STAGES.includes(stage)) throw new Error(`stage must be one of ${STAGES.join(', ')}`);
  const passed = [], sent_back = [], waived = [], auto_fixed = [], rejected = [];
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

    if (stage === 'script') {
      // Auto-fix ONCE. Then whatever is still wrong is waived: logged, never a block.
      const slotCfg = cfg?.slots?.find(s => item.slot_key.endsWith(s.id));
      const fx = brand ? fixOnce(item, slotCfg || {}, brand) : { item, fixes: [], remaining: [] };
      const fixedNewsletter = fx.fixes.some(f => /newsletter/i.test(f));
      const unresolved = issues.filter(i => !(fixedNewsletter && NEWSLETTER_ISSUE.test(i)));
      const patch = { reviews: { ...reviews, script: { ...rec, auto_fixes: fx.fixes, unresolved } } };
      if (fx.fixes.length) { patch.script = fx.item.script; patch.caption = fx.item.caption; patch.auto_fixes = [...(item.auto_fixes || []), ...fx.fixes]; patch.video_hash = null; auto_fixed.push({ slot_key: item.slot_key, fixes: fx.fixes }); }
      const stillWrong = [...unresolved, ...fx.remaining];
      if (stillWrong.length) { patch.waived_checks = addWaived(item, stillWrong); waived.push({ slot_key: item.slot_key, stage, waived: stillWrong }); }
      if (patch.video_hash === null && item.format) patch.video_hash = videoHash({ ...item, ...patch, video_hash: undefined });
      store.updateLedgerItem(item.slot_key, patch);
      continue;
    }

    // design review
    if (!item.design_sendbacks) {
      const cleared = { format: null, params: null, data: null, palette: null, video_hash: null, is_experiment: null, experiment_id: null, hypothesis: null, visual_variant: null, design_by: null, designed_at: null };
      store.updateLedgerItem(item.slot_key, { ...cleared, reviews: { ...reviews, design: rec }, status: 'scripted', design_feedback: issues, design_sendbacks: 1 });
      sent_back.push({ slot_key: item.slot_key, stage, issues });
    } else {
      store.updateLedgerItem(item.slot_key, { reviews: { ...reviews, design: { ...rec, unresolved: issues } }, waived_checks: addWaived(item, issues.map(i => `design review: ${i}`)) });
      waived.push({ slot_key: item.slot_key, stage, waived: issues });
    }
  }
  return { passed, sent_back, auto_fixed, waived, rejected };
}
