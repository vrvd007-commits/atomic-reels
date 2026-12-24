// The checking agents' code half. One checker per step, each pure and testable. A checker never edits anything:
// it returns { ok, problems[], warnings[] } and the caller decides what to do.
//   checkScript  : the script step   (what is said, the caption, the facts)
//   checkDesign  : the design step   (format, layout, colour; does it suit this script and this slot)
//   checkRender  : the render step   (the finished video; see src/render/check.js for the file-level checks)
//   checkPost    : the publish step  (what Instagram actually has, compared with what was planned)
import { validateCaption } from '../core/rules.js';

export const SPEECH_CHARS_PER_SEC = 13;
const BANNED_PROMO = /\b(founders?'? offer|first week free|deposit|per (hour|week|session|term)|enrol(l)?ment|our (tutoring )?cent(re|er)|warehouse)\b/i;
const FILLER = /\b(in today'?s video|hey guys|what'?s up guys|don'?t forget to (like|subscribe)|smash that)\b/i;
const DESIGN_FIELDS = ['format', 'visual_variant', 'palette', 'layout', 'colours', 'colors', 'experiment_id', 'hypothesis', 'is_experiment'];
const spoken = s => String(s || '').replace(/\*/g, '');

/** Script step. `slotCfg` is the slot's entry in config/slots.json. */
export function checkScript(item, slotCfg = {}, brand) {
  const problems = [], warnings = [];
  const text = spoken(item.script).trim();
  if (!text) problems.push('script is empty');
  const words = text ? text.split(/\s+/).length : 0;
  if (text && words < 20) problems.push(`script is only ${words} words (need at least 20 to fill the Reel)`);
  if (slotCfg.maxScriptChars && text.length > slotCfg.maxScriptChars) problems.push(`script is ${text.length} spoken characters; this slot allows ${slotCfg.maxScriptChars} (about ${Math.round(slotCfg.maxScriptChars / SPEECH_CHARS_PER_SEC)}s of speech). Shorten it.`);
  const sec = text.length / SPEECH_CHARS_PER_SEC;
  if (slotCfg.durationSec && text && sec > slotCfg.durationSec[1] - 2) problems.push(`about ${sec.toFixed(0)}s of speech will not fit the ${slotCfg.durationSec[1]}s limit`);
  if (/[$\\]|\^|\b[a-z]\s?=\s?[a-z0-9]/i.test(text) && !/ squared| over | equals /i.test(text)) warnings.push('script may contain symbols read badly aloud; write maths as words');
  if (BANNED_PROMO.test(`${item.script}\n${item.caption || ''}`)) problems.push('mentions the centre, prices or an offer; this account promotes only the free newsletter');
  if (FILLER.test(text)) problems.push('opens with filler; the first line must be the hook');
  // Standing rule: every Reel promotes the free weekly newsletter, in the script as well as the caption and the closing card.
  if (text && !/newsletter/i.test(text)) problems.push('the script must end by saying the free weekly newsletter at atomicacademics.com.au/study (every Reel, no exceptions)');
  const stars = (item.script.match(/\*/g) || []).length;
  if (stars % 2) problems.push('unbalanced * markers around key words');
  if (stars === 0) warnings.push('no *key word* markers: no orange emphasis in the captions');
  const hook = String(item.hook || '').trim();
  if (hook && text && !text.toLowerCase().startsWith(hook.toLowerCase().slice(0, 12)) && hook.length > 60) warnings.push('on-screen hook is long; keep it under 60 characters so it reads in one glance');
  if (item.caption && brand) problems.push(...validateCaption(item.caption, brand).problems);
  // The script step must not make design decisions. Report them so the agent learns, and the plan step strips them.
  const stray = DESIGN_FIELDS.filter(f => item[f] !== undefined && item[f] !== null && item[f] !== '');
  if (stray.length) warnings.push(`design fields ignored at the script step: ${stray.join(', ')}`);
  return { ok: problems.length === 0, problems, warnings };
}

/** How much text each part of a card-trap picture may hold before it stops looking good on a phone. */
export const TEXT_LIMITS = { title: 40, titleLines: 2, card: 30, tag: 18, pill: 38, line: 30, cards: 5 };

/** Characters a viewer actually sees: LaTeX commands, braces and script markers do not count. */
export const visibleLength = s => String(s || '').replace(/\\(?:text|mathrm|dfrac|tfrac|frac)\b/g, '').replace(/\\[a-zA-Z]+/g, 'x').replace(/\\.|[{}^_*$]/g, '').trim().length;

function tooLong(item) {
  if (item.format !== 'card-trap' || !item.data) return [];
  const out = [], L = TEXT_LIMITS, d = item.data;
  const check = (what, text, max) => { const n = visibleLength(text); if (n > max) out.push(`${what} is ${n} characters; keep it to ${max} or fewer`); };
  const lines = String(d.title || item.hook || '').split('\n');
  if (lines.length > L.titleLines) out.push(`headline has ${lines.length} lines; use ${L.titleLines} at most`);
  check('headline', lines.join(' '), L.title);
  if ((d.cards || []).length > L.cards) out.push(`${d.cards.length} cards; use ${L.cards} at most`);
  (d.cards || []).forEach(c => {
    if (c.latex) check(`${c.type} card`, c.latex, L.card);
    if (c.tag) check(`${c.type} tag`, c.tag, L.tag);
    if (c.text) check('pill', c.text, L.pill);
    (c.lines || []).forEach(l => check('working line', l, L.line));
    if (c.foot) check('working footnote', c.foot, L.line);
  });
  return out;
}

/** Design step. `registry` gives format status and variants; `history` is earlier items for the repetition view. */
export function checkDesign(item, { slot, slotCfg = {}, registry, brand, history = [] } = {}) {
  const problems = [], warnings = [];
  const f = registry?.get(item.format);
  if (!f) { problems.push(`format "${item.format}" does not exist`); return { ok: false, problems, warnings }; }
  if (['retired', 'candidate'].includes(f.status)) problems.push(`format "${item.format}" is ${f.status} and cannot be posted`);
  const variant = item.params?.variant;
  if (f.variants?.length) {
    if (!variant) problems.push(`format "${item.format}" needs a variant (${f.variants.join(', ')})`);
    else if (!f.variants.includes(variant)) problems.push(`variant "${variant}" is not one of ${f.variants.join(', ')} for ${item.format}`);
  } else if (variant) warnings.push(`format "${item.format}" has no variants; "${variant}" is ignored`);
  // Standing rule: the closing card must show the newsletter address on every Reel.
  if (brand?.site && !String(item.cta?.sub || '').toLowerCase().includes(brand.site.toLowerCase())) problems.push(`closing card must show ${brand.site} (every Reel shows the free weekly newsletter)`);
  if (item.palette) {
    const allowed = new Set(Object.values(brand?.colors || {}).map(c => c.toLowerCase()));
    for (const c of Object.values(item.palette)) if (!allowed.has(String(c).toLowerCase())) problems.push(`colour ${c} is not in the brand palette`);
  }
  // Too much text is rejected for an agent's design. The code fallback is only warned: the template shrinks it to fit,
  // and a plain Reel is better than an empty slot.
  (item.design_by === 'auto-fallback' ? warnings : problems).push(...tooLong(item));
  // Fit: maths formats need steps; a format that shows worked steps needs them in the data.
  if (item.hasMaths && f.designElements?.includes('katex-maths') && !(item.steps?.length && item.problemLatex)) problems.push('this format shows worked maths but the item has no problemLatex and steps');
  if (slotCfg.experiment) {
    for (const k of ['is_experiment', 'experiment_id', 'hypothesis', 'visual_variant']) if (item[k] === undefined || item[k] === '') problems.push(`experiment missing ${k}`);
    const before = history.filter(h => !h.is_experiment && new Date(h.scheduledAt) < new Date(item.scheduledAt || slot?.scheduledAt || Date.now())).sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt)).slice(0, 3);
    const clash = before.find(h => h.format === item.format);
    if (clash) problems.push(`experiment must look completely different: format "${item.format}" was used in ${clash.slot_key}`);
  }
  // Variety across the day: three standard Reels in a row with the same variant read as one template.
  const recent = history.filter(h => new Date(h.scheduledAt) < new Date(item.scheduledAt || Date.now())).sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt)).slice(0, 2);
  if (recent.length === 2 && recent.every(h => h.format === item.format && (h.params?.variant || h.visual_variant) === variant)) warnings.push('same format and colour as the last two Reels; the feed will look samey');
  return { ok: problems.length === 0, problems, warnings };
}

/** Render step: judge the measurements taken from the finished file (see src/render/check.js: inspectRender). */
export function checkRender(m, { slotCfg = {}, scriptChars = 0 } = {}) {
  const problems = [], warnings = [];
  const [lo, hi] = slotCfg.durationSec || [15, 60];
  if (m.durationSec < lo - 0.25 || m.durationSec > hi + 0.25) problems.push(`duration ${m.durationSec?.toFixed(1)}s outside ${lo}-${hi}s`);
  if (m.meanVolumeDb === null || m.meanVolumeDb < -35) problems.push(`audio too quiet or missing (${m.meanVolumeDb} dB)`);
  if (m.maxVolumeDb !== null && m.maxVolumeDb > -0.5) warnings.push(`audio peaks at ${m.maxVolumeDb} dB; it may clip`);
  if (m.blackSec > 1.0) problems.push(`${m.blackSec.toFixed(1)}s of black frames`);
  if (m.frozenSec > 4) problems.push(`picture is frozen for ${m.frozenSec.toFixed(1)}s`);
  else if (m.frozenSec > 2.5) warnings.push(`picture is frozen for ${m.frozenSec.toFixed(1)}s`);
  if (m.silentLongestSec > 5) problems.push(`${m.silentLongestSec.toFixed(1)}s of dead silence in one stretch`);
  else if (m.silentLongestSec > 3) warnings.push(`${m.silentLongestSec.toFixed(1)}s of near-silence in one stretch`);
  if (m.distinctFrames !== undefined && m.distinctFrames < 3) problems.push('picture hardly changes; it looks like a still image');
  if (m.speechSec && scriptChars) {
    const expected = scriptChars / SPEECH_CHARS_PER_SEC;
    if (Math.abs(m.speechSec - expected) > Math.max(4, expected * 0.45)) warnings.push(`speech lasts ${m.speechSec.toFixed(0)}s but the script suggests ${expected.toFixed(0)}s: check pacing`);
  }
  return { ok: problems.length === 0, problems, warnings };
}

/** Publish step: compare what was planned with the slot's final record. */
export function checkPost({ item, slotState, logRow } = {}) {
  const problems = [], warnings = [];
  if (!slotState) problems.push('no slot record exists');
  else {
    if (slotState.status !== 'PUBLISHED') problems.push(`slot is ${slotState.status}, not PUBLISHED`);
    if (!slotState.ig_media_id && !slotState.igMediaId && !logRow?.ig_media_id) problems.push('no Instagram media id was recorded');
    const lateMin = slotState.published_at && item?.scheduledAt ? (new Date(slotState.published_at) - new Date(item.scheduledAt)) / 60000 : null;
    if (lateMin !== null && lateMin > 20) warnings.push(`went out ${Math.round(lateMin)} minutes late`);
  }
  if (item && !item.videoUrl) problems.push('item has no stored video');
  if (item && !item.caption_final) warnings.push('posted with the Content agent draft caption (the Captions agent had not finalised it)');
  return { ok: problems.length === 0, problems, warnings };
}

export const DESIGN_FIELD_NAMES = DESIGN_FIELDS;
