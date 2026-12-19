import crypto from 'node:crypto';

const DAY_MS = 86400000;

/** Stable hash of what makes a video "the same video": script, format and render parameters. */
export function videoHash(item) {
  const canon = JSON.stringify({
    script: (item.script || '').trim().toLowerCase().replace(/\s+/g, ' '),
    format: item.format,
    params: item.params || {}
  });
  return crypto.createHash('sha256').update(canon).digest('hex').slice(0, 24);
}

/**
 * Anti-repetition. `history` holds earlier items: { video_hash, hook_structure, format, scheduledAt }.
 * Fails if the same hash was used inside the window, or if the item directly before it in time
 * used the same hook structure or the same format/layout.
 */
export function checkAntiRepetition(item, history, cfg) {
  const reasons = [];
  const at = new Date(item.scheduledAt).getTime();
  const windowMs = cfg.antiRepetition.videoHashWindowDays * DAY_MS;
  const hash = item.video_hash || videoHash(item);

  for (const h of history) {
    const t = new Date(h.scheduledAt).getTime();
    if (h.video_hash === hash && Math.abs(at - t) < windowMs) {
      reasons.push(`identical video_hash used within ${cfg.antiRepetition.videoHashWindowDays} days`);
      break;
    }
  }

  const previous = history
    .filter(h => new Date(h.scheduledAt).getTime() < at)
    .sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt))[0];
  if (previous) {
    if (cfg.antiRepetition.noBackToBackHookStructure && previous.hook_structure === item.hook_structure) {
      reasons.push(`hook structure "${item.hook_structure}" repeats the previous post`);
    }
    // "Layout" = format plus its visual variant, so a navy board then a cream board is a different look.
    const layout = f => `${f.format}|${f.visual_variant || f.params?.variant || ''}`;
    if (cfg.antiRepetition.noBackToBackFormat && layout(previous) === layout(item)) {
      reasons.push(`layout "${layout(item)}" repeats the previous post`);
    }
  }
  // The experiment slot (every fourth Reel) must change the style completely: a different FORMAT from each of
  // the three standard posts before it, not just another colour of the same template.
  if (item.is_experiment) {
    const standard = history
      .filter(h => !h.is_experiment && new Date(h.scheduledAt).getTime() < at)
      .sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt)).slice(0, 3);
    const clash = standard.find(h => h.format === item.format);
    if (clash) reasons.push(`experiment must look completely different: format "${item.format}" was used in ${clash.slot_key}`);
  }
  return { ok: reasons.length === 0, reasons };
}

const US_SPELLINGS = ['color', 'organize', 'organizing', 'realize', 'center', 'favorite', 'math', 'practicing'];
const EMOJI = /\p{Extended_Pictographic}/gu;
const STAT_CLAIM = /\b\d{1,3}\s?%\s+(of\s+)?(students|kids|people|vce)/i;

export function validateCaption(caption, brand) {
  const problems = [];
  const lines = caption.split('\n');
  const hook = (lines[0] || '').trim();
  if (!hook) problems.push('missing hook line');
  if (hook.length > brand.captionRules.hookMaxChars) problems.push(`hook is ${hook.length} chars (max ${brand.captionRules.hookMaxChars})`);

  const hashtags = caption.match(/#[\p{L}\p{N}_]+/gu) || [];
  const [hMin, hMax] = brand.captionRules.hashtags;
  if (hashtags.length < hMin || hashtags.length > hMax) problems.push(`${hashtags.length} hashtags (need ${hMin}-${hMax})`);

  const emojis = caption.match(EMOJI) || [];
  if (emojis.length > brand.captionRules.maxEmojis) problems.push(`${emojis.length} emojis (max ${brand.captionRules.maxEmojis})`);

  if (!caption.toLowerCase().includes(brand.site)) problems.push(`missing CTA to ${brand.site}`);

  const bodyLines = lines.slice(1).filter(l => l.trim() && !l.trim().startsWith('#') && !l.toLowerCase().includes(brand.site));
  const [bMin, bMax] = brand.captionRules.benefitLines;
  if (bodyLines.length < bMin || bodyLines.length > bMax) problems.push(`${bodyLines.length} benefit lines (need ${bMin}-${bMax})`);

  const lower = caption.replace(/#[\p{L}\p{N}_]+/gu, '').toLowerCase();
  for (const w of US_SPELLINGS) {
    if (new RegExp(`\\b${w}\\b`).test(lower)) problems.push(`US spelling "${w}" (use Australian English)`);
  }
  return { ok: problems.length === 0, problems };
}

/** Whole-item check before a slot is accepted into the render queue. */
export function validateItem(item, slot, brand) {
  const problems = [];
  for (const f of ['script', 'caption', 'format', 'hook_structure', 'subject']) {
    if (!item[f]) problems.push(`missing ${f}`);
  }
  if (item.caption) problems.push(...validateCaption(item.caption, brand).problems);

  // Unverifiable statistics are not allowed without a recorded basis (e.g. a VCAA examiner report).
  const text = `${item.script || ''}\n${item.caption || ''}`;
  if (STAT_CLAIM.test(text) && !item.claimBasis) problems.push('statistic claim without claimBasis');

  // Anything with a maths answer must have been verified.
  if (item.hasMaths && item.mathsVerified !== true) problems.push('maths answer not verified');

  if (slot.experiment) {
    for (const f of ['is_experiment', 'experiment_id', 'hypothesis', 'visual_variant']) {
      if (item[f] === undefined || item[f] === null || item[f] === '') problems.push(`experiment missing ${f}`);
    }
    if (item.experiment_id && !/^[A-Za-z0-9][A-Za-z0-9-]*-AI-\d+$/.test(item.experiment_id)) {
      problems.push('experiment_id must look like Methods-2021-Q9c-exam-trap-AI-5');
    }
  }
  return { ok: problems.length === 0, problems };
}
