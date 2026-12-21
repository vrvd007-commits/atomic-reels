// Posting rules: a failed check NEVER stops a slot from posting, with ONE exception: a maths answer that is not verified.
//
//   maths       -> hard rule. Fix the answer or swap in a different question. Never post unverified or wrong maths.
//   unrenderable-> the item has no script, caption or format, so there is nothing to render. Swap in a fallback Reel.
//   soft        -> everything else (newsletter line, promotion, weak hook, caption format, repetition, length, experiment
//                  fields, reviewer opinions). Auto-fix once; if it still fails, WAIVE it: post anyway and log it.
//
// A waived check is stored on the item as `waived_checks` (strings). The phone alert for the post and the health report both show it.
import { checkScript } from '../agent/checks.js';
import { validateCaption } from './rules.js';

// Short on purpose: every spoken character costs a voice credit and the script has a length cap.
export const NEWSLETTER_LINES = [
  'Free weekly newsletter at atomicacademics.com.au/study.',
  'Get the free weekly newsletter at atomicacademics.com.au/study.',
  'Join the free weekly newsletter at atomicacademics.com.au/study.'
];

const MATHS = /\bmaths\b.*(not verified|check failed)|hasMaths but no mathChecks/i;
const UNRENDERABLE = /^missing (script|caption|format)\b|^script is empty/i;

/** Splits a list of problem strings into the three kinds above. */
export function classify(problems = []) {
  const out = { maths: [], unrenderable: [], soft: [] };
  for (const p of problems) (MATHS.test(p) ? out.maths : UNRENDERABLE.test(p) ? out.unrenderable : out.soft).push(p);
  return out;
}

const endsSentence = s => /[.!?]["')\]]?\s*$/.test(s);
const hasNewsletter = s => /newsletter/i.test(String(s || '').replace(/\*/g, ''));

/** Deterministic pick so the same item always gets the same wording, but different Reels get different wording. */
function pickLine(item) {
  let h = 0; for (const c of String(item.slot_key || item.hook || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return NEWSLETTER_LINES[h % NEWSLETTER_LINES.length];
}

/**
 * ONE automatic repair pass. Pure: returns { item, fixes[] } and never throws.
 *   - script without a spoken newsletter line: append one as the FINAL sentence
 *   - caption without the newsletter address: add the call to action above the hashtags
 *   - unbalanced * emphasis markers: remove them
 */
export function autoFix(item, brand) {
  const fixes = [], out = { ...item };
  const site = brand?.site || 'atomicacademics.com.au/study';
  if (out.script && !hasNewsletter(out.script)) {
    const base = String(out.script).trim();
    out.script = `${base}${endsSentence(base) ? '' : '.'} ${pickLine(out)}`;
    fixes.push('added the spoken newsletter line as the final sentence');
  }
  if ((String(out.script || '').match(/\*/g) || []).length % 2) { out.script = out.script.replace(/\*/g, ''); fixes.push('removed unbalanced * markers'); }
  if (out.caption && !out.caption.toLowerCase().includes(site)) {
    const lines = out.caption.split('\n');
    const cta = `Get a free VCE study tip like this every week: ${site}`;
    const at = lines.findIndex((l, i) => i > 0 && l.trim().startsWith('#'));
    if (at === -1) lines.push(cta); else lines.splice(at, 0, cta);
    out.caption = lines.join('\n');
    fixes.push('added the newsletter address to the caption');
  }
  return { item: out, fixes };
}

/** Every code-checkable problem with a script and its caption, as plain strings. */
export function scriptProblems(item, slotCfg, brand) {
  const c = checkScript(item, slotCfg, brand);
  return c.problems;
}

/**
 * Fix once, then recheck. Returns { item, fixes, remaining } where `remaining` is what is still wrong after the fix.
 * Callers decide what to do with `remaining` using classify().
 */
export function fixOnce(item, slotCfg, brand) {
  const before = scriptProblems(item, slotCfg, brand);
  if (!before.length) return { item, fixes: [], remaining: [] };
  const { item: fixed, fixes } = autoFix(item, brand);
  return { item: fixed, fixes, remaining: scriptProblems(fixed, slotCfg, brand) };
}

/** Adds reasons to an item's waived list without duplicates. */
export function addWaived(item, reasons) {
  const set = new Set([...(item.waived_checks || []), ...reasons.map(String).filter(Boolean)]);
  return [...set];
}

/** What the phone alert and the health report say about waived checks on an item (reviewer fails included). */
export function waivedReasons(item) {
  const r = [...(item.waived_checks || [])];
  for (const stage of ['script', 'design']) {
    const rv = item.reviews?.[stage];
    // New records list their unresolved issues in waived_checks already; only older records (no `unresolved`) are read from the review.
    if (rv?.verdict === 'fail' && rv.unresolved === undefined) for (const i of rv.issues || []) r.push(`${stage} review: ${i}`);
  }
  return [...new Set(r)];
}

export { validateCaption };
