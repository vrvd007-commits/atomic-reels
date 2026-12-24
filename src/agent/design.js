// The design step. The Content agent plans SCRIPTS only (what is said, the caption, the lesson). Design is decided here,
// afterwards, by the Design agent (docs/agents/design-agent.md) through `design-brief` and `design-apply`, or, when that
// agent has not run, by the plain-code fallback `autoDesign` so the feed never goes empty.
//
// A scripted item has status 'scripted'. Applying a design that passes checkDesign makes it 'planned', which is what the
// rest of the pipeline (tick, captions, chief) already understands.
import { daySchedule, localDate, addDays } from '../core/time.js';
import { checkDesign, visibleLength, TEXT_LIMITS, DESIGN_FIELD_NAMES } from './checks.js';
import { videoHash, checkAntiRepetition } from '../core/rules.js';
import { aggregate } from '../learn/score.js';
import { chooseNext } from '../learn/policy.js';
import { learningReport } from '../learn/lifecycle.js';

const slug = s => String(s || 'reel').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'reel';

/** Items waiting for a design, soonest first. */
export function scriptedItems(store, now = new Date()) {
  return store.ledger().items.filter(i => i.status === 'scripted' && new Date(i.scheduledAt) > now)
    .sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)));
}

/** Everything the Design agent needs: the scripts to dress, the formats and variants it may use, what has worked, what came before. */
export function designBrief({ store, registry, cfg, brand, now = new Date() }) {
  const records = store.performance().videos;
  const agg = aggregate(records, { now });
  const ledger = store.ledger().items.filter(i => i.status !== 'blocked');
  const slotRole = key => (cfg.slots.find(s => key.endsWith(s.id))?.experiment ? 'experiment' : 'standard');
  const formats = registry.list().filter(f => ['active', 'trial'].includes(f.status)).map(f => ({
    id: f.id, status: f.status, label: f.label, variants: f.variants || [], elements: f.designElements, idea: f.idea,
    template_docs: `header comment of src/render/templates/${f.template}.html`,
    measured: (() => { const a = agg.get(`format:${f.id}`); return a ? { n: a.n, score: +a.shrunk.toFixed(3) } : { n: 0 }; })()
  }));
  const todo = scriptedItems(store, now).map(i => ({
    slot_key: i.slot_key, scheduled_at: i.scheduledAt, role: slotRole(i.slot_key), duration_sec: cfg.slots.find(s => i.slot_key.endsWith(s.id))?.durationSec,
    subject: i.subject, subjectTag: i.subjectTag, hook: i.hook, script: i.script, lesson: i.lesson, hasMaths: !!i.hasMaths,
    problemLatex: i.problemLatex, steps: i.steps, design_feedback: i.design_feedback || undefined,
    suggestion: chooseNext({ registry, records, role: slotRole(i.slot_key), now })
  }));
  return {
    generated_at: now.toISOString(), brand_colours: brand.colors, safe_zone: brand.safeZone, formats, to_design: todo,
    already_designed_nearby: ledger.filter(i => i.status !== 'scripted' && new Date(i.scheduledAt) > new Date(now.getTime() - 2 * 86400000)).sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)))
      .map(i => ({ slot_key: i.slot_key, format: i.format, variant: i.params?.variant || i.visual_variant, is_experiment: !!i.is_experiment })),
    learning: learningReport({ registry, records, now }),
    playbook: 'docs/DESIGN_PLAYBOOK.md', notes_from_previous_days: (store.performance().notes || []).slice(-10)
  };
}

function mergeDesign(item, d, slotCfg, now) {
  const out = { ...item };
  out.format = d.format;
  out.params = { ...(item.params || {}), ...(d.variant ? { variant: d.variant } : {}) };
  if (d.data) out.data = d.data;
  for (const k of ['problemLatex', 'steps', 'cta']) if (d[k] !== undefined) out[k] = d[k];
  if (d.palette) out.palette = d.palette;
  out.design_notes = d.notes ? String(d.notes).slice(0, 400) : out.design_notes;
  if (slotCfg?.experiment) {
    out.is_experiment = true;
    out.visual_variant = d.variant || d.visual_variant || d.format;
    out.experiment_id = d.experiment_id || `${slug(item.subject)}-${slug(item.slot_key.slice(0, 10))}-${slug(d.format)}-AI-${Number(item.slot_key.slice(8, 10)) || 1}`;
    out.hypothesis = d.hypothesis || `A ${d.format} look will beat the house card style on watch time for this topic`;
  }
  if (!out.cta) out.cta = { headline: 'Free weekly study email', sub: 'atomicacademics.com.au/study' };
  // a new design is a new picture: drop the old verdict so the Design checker looks at it again
  out.design_feedback = null;
  if (out.reviews?.design) out.reviews = { ...out.reviews, design: undefined };
  out.design_by = d.by || 'design-agent';
  out.designed_at = now.toISOString();
  out.status = 'planned';
  delete out.video_hash;
  out.video_hash = videoHash(out);
  return out;
}

/**
 * Applies the Design agent's choices. Each is checked by checkDesign and the repetition rules; one bad design never blocks the rest.
 * A design may only be applied to an item that is still 'scripted' (or 'planned' and not yet rendered, so it can be redone).
 */
export function applyDesigns({ store, registry, cfg, brand, designs, now = new Date() }) {
  const accepted = [], rejected = [], warnings = [];
  const list = Array.isArray(designs) ? designs : designs.designs || [];
  for (const d of list) {
    const items = store.ledger().items;
    const item = items.find(i => i.slot_key === d.slot_key);
    const problems = [];
    if (!item) { rejected.push({ slot_key: d.slot_key, problems: ['no such slot in the plan'] }); continue; }
    if (!(item.status === 'scripted' || (item.status === 'planned' && !item.videoUrl))) { rejected.push({ slot_key: d.slot_key, problems: [`slot is ${item.status}; designs only apply before rendering`] }); continue; }
    if (new Date(item.scheduledAt) <= now) { rejected.push({ slot_key: d.slot_key, problems: ['slot time has already passed'] }); continue; }
    const slotCfg = cfg.slots.find(s => item.slot_key.endsWith(s.id));
    const merged = mergeDesign(item, d, slotCfg, now);
    merged.scheduledAt = item.scheduledAt;
    const history = items.filter(i => i.status !== 'blocked' && i.status !== 'scripted' && i.slot_key !== item.slot_key);
    const c = checkDesign(merged, { slotCfg, registry, brand, history });
    problems.push(...c.problems);
    const rep = checkAntiRepetition(merged, history, cfg);
    problems.push(...rep.reasons);
    if (problems.length) { rejected.push({ slot_key: d.slot_key, problems }); continue; }
    store.updateLedgerItem(item.slot_key, merged);
    accepted.push(item.slot_key);
    if (c.warnings.length) warnings.push({ slot_key: item.slot_key, warnings: c.warnings });
  }
  return { accepted, rejected, warnings };
}

// ---------- fallback: plain code, used only when the Design agent has not dressed a script in time ----------

/** A short two-line headline from the hook: its shortest question or sentence, with the second line in orange. */
function shortTitle(hook) {
  const parts = String(hook || '').replace(/\*/g, '').split(/(?<=[.?!:])\s+/).filter(Boolean);
  const fits = parts.filter(p => visibleLength(p) <= TEXT_LIMITS.title);
  const pick = fits.find(p => p.endsWith('?')) || fits.at(-1) || parts.join(' ');
  const words = pick.split(/\s+/);
  if (words.length < 2) return pick;
  // break where the two lines come out most even
  const cuts = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]);
  const [top, bottom] = cuts.sort((x, y) => Math.max(x[0].length, x[1].length) - Math.max(y[0].length, y[1].length))[0];
  return `${top}\n*${bottom}*`;
}

function cardTrapData(item) {
  const L = item.lesson || {};
  if (!L.question || !L.mistake || !L.fix) return null;
  const short = (s, max) => (visibleLength(s) <= max ? s : undefined);
  const cards = [{ type: 'question', latex: L.question }, { type: 'wrong', latex: L.mistake, tag: short(L.mistakeTag, TEXT_LIMITS.tag) || 'Mistake' }];
  // the optional cards are only used when their text is short enough to look good
  const lines = Array.isArray(L.working) ? L.working.filter(l => short(l, TEXT_LIMITS.line)).slice(0, 3) : [];
  if (lines.length) cards.push({ type: 'work', lines, foot: short(L.workingFoot, TEXT_LIMITS.line) });
  cards.push({ type: 'right', latex: L.fix, tag: short(L.fixTag, TEXT_LIMITS.tag) || 'The fix' });
  if (L.tip && short(L.tip, TEXT_LIMITS.pill)) cards.push({ type: 'pill', text: L.tip });
  return { title: shortTitle(item.hook), cards };
}

/**
 * Chooses a design for one scripted item without any agent. Only formats whose data can be built from the script's own
 * lesson are used here (card-trap from `lesson`, whiteboard-solve from `steps`). Returns a design object or null.
 */
export function autoDesign(item, { registry, cfg, store, now = new Date(), rng = Math.random }) {
  const slotCfg = cfg.slots.find(s => item.slot_key.endsWith(s.id));
  const history = store.ledger().items.filter(i => i.status !== 'blocked' && i.status !== 'scripted' && i.slot_key !== item.slot_key)
    .sort((a, b) => String(b.scheduledAt).localeCompare(String(a.scheduledAt)));
  const before = history.filter(h => new Date(h.scheduledAt) < new Date(item.scheduledAt));
  const lastFormat = before[0]?.format;
  const lastVariant = before[0]?.params?.variant || before[0]?.visual_variant;
  const builders = { 'card-trap': it => { const d = cardTrapData(it); return d && { data: d }; }, 'whiteboard-solve': it => (it.steps?.length && it.problemLatex ? {} : null) };
  const usable = id => { const f = registry.get(id); return f && ['active', 'trial'].includes(f.status) && builders[id] && builders[id](item); };
  const bannedFormats = new Set(slotCfg?.experiment ? before.filter(h => !h.is_experiment).slice(0, 3).map(h => h.format) : [lastFormat].filter(Boolean));
  const records = store.performance().videos;
  const pick = chooseNext({ registry, records, role: slotCfg?.experiment ? 'experiment' : 'standard', rng, now, lastFormat });
  const order = [pick.format, 'card-trap', 'whiteboard-solve'].filter(Boolean);
  const format = order.find(id => !bannedFormats.has(id) && usable(id));
  if (!format) return null;
  const f = registry.get(format);
  const variants = (f.variants || []).filter(v => v !== lastVariant);
  const variant = variants.length ? variants[Math.floor(rng() * variants.length)] : f.variants?.[0];
  const built = builders[format](item) || {};
  return { slot_key: item.slot_key, format, variant, ...built, by: 'auto-fallback', notes: 'Chosen by the code fallback because no design had been supplied.' };
}

/** Runs the fallback over every scripted item in the render window. Returns what was designed and what could not be. */
export function autoDesignDue({ store, registry, cfg, brand, now = new Date(), withinDays = 4, rng = Math.random }) {
  const today = localDate(now, cfg.timezone);
  const limit = addDays(today, withinDays);
  const todo = scriptedItems(store, now).filter(i => localDate(new Date(i.scheduledAt), cfg.timezone) <= limit);
  const designs = [], unresolved = [];
  for (const it of todo) { const d = autoDesign(it, { registry, cfg, store, now, rng }); if (d) designs.push(d); else unresolved.push(it.slot_key); }
  const result = { accepted: [], rejected: [], warnings: [] };
  // Apply one at a time so each design sees the ones before it (variety and repetition rules).
  for (const d of designs) { const r = applyDesigns({ store, registry, cfg, brand, designs: [d], now }); result.accepted.push(...r.accepted); result.rejected.push(...r.rejected); result.warnings.push(...r.warnings); }
  return { ...result, unresolved };
}

export { DESIGN_FIELD_NAMES };
