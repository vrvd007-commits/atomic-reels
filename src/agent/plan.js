import { daySchedule } from '../core/time.js';
import { validateItem, checkAntiRepetition, videoHash } from '../core/rules.js';
import { runMathChecks } from './mathcheck.js';
import { checkScript, DESIGN_FIELD_NAMES } from './checks.js';

/**
 * Takes the Content agent's plan and decides, item by item, whether it enters the ledger.
 * The agent cannot mark maths as verified itself: items with hasMaths must carry `mathChecks`, and THIS code runs them.
 * Returns {accepted[], rejected[{slot_key, problems[]}]}. One bad item never blocks the others.
 */
export async function ingestPlan({ store, registry, cfg, brand, plan, now = new Date(), mathRunner = runMathChecks, scriptsOnly = false }) {
  const accepted = [], rejected = [], warnings = [];
  const items = Array.isArray(plan) ? plan : plan.items || [];
  for (const raw of items) {
    const item = { ...raw }; delete item.mathsVerified; delete item.videoUrl; delete item.video_hash;
    const problems = [];
    const key = item.slot_key;
    const m = /^(\d{4}-\d{2}-\d{2})-(S\d+)$/.exec(key || '');
    const slot = m && daySchedule(m[1], cfg).find(s => s.slotId === m[2]);
    if (!slot) { rejected.push({ slot_key: key, problems: ['unknown slot key'] }); continue; }
    if (slot.scheduledAt <= now) problems.push('slot time has already passed');
    const existing = store.ledger().items.find(i => i.slot_key === key);
    if (existing && existing.status !== 'blocked' && !['planned', 'scripted'].includes(existing.status)) problems.push(`slot already ${existing.status}; will not overwrite`);
    const sc0 = cfg.slots.find(s => s.id === slot.slotId);
    // Migration safety: an older Content agent prompt still sends a format. Such an item takes the full legacy checks below, so nothing is lost while the prompt is being updated.
    if (scriptsOnly && item.format) warnings.push({ slot_key: key, warnings: ['plan carried its own format (old Content agent prompt); accepted as already designed. Update the Content agent to scripts-only.'] });
    if (scriptsOnly && !item.format) {
      // Scripts only: the Content agent does not choose format, layout or colour. Anything it sent for those is dropped.
      const dropped = DESIGN_FIELD_NAMES.filter(k => item[k] !== undefined); for (const k of DESIGN_FIELD_NAMES) delete item[k]; delete item.params; delete item.data;
      if (dropped.length) warnings.push({ slot_key: key, warnings: [`design fields dropped (the design step decides these): ${dropped.join(', ')}`] });
      if (item.hasMaths) {
        if (!Array.isArray(item.mathChecks) || !item.mathChecks.length) problems.push('hasMaths but no mathChecks supplied');
        else { const r = await mathRunner(item.mathChecks); if (r.ok) item.mathsVerified = true; else problems.push(`maths check failed: ${r.error || JSON.stringify(r.results.filter(x => !x.ok).map(x => x.check))}`); }
      }
      item.scheduledAt = slot.scheduledAt.toISOString();
      const sv = checkScript(item, sc0, brand); problems.push(...sv.problems); if (sv.warnings.length) warnings.push({ slot_key: key, warnings: sv.warnings });
      for (const f of ['script', 'caption', 'hook_structure', 'subject', 'hook']) if (!item[f]) problems.push(`missing ${f}`);
      const others = store.ledger().items.filter(i => i.status !== 'blocked' && i.slot_key !== key);
      const hooks = others.filter(o => new Date(o.scheduledAt) > new Date(now - 14 * 86400000) && o.hook && o.hook.trim().toLowerCase() === String(item.hook || '').trim().toLowerCase());
      if (hooks.length) problems.push(`hook already used in ${hooks[0].slot_key}`);
      const prev = others.filter(o => new Date(o.scheduledAt) < slot.scheduledAt).sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt))[0];
      if (cfg.antiRepetition?.noBackToBackHookStructure && prev && prev.hook_structure === item.hook_structure) problems.push(`hook structure "${item.hook_structure}" repeats the previous post`);
      if (problems.length) { rejected.push({ slot_key: key, problems }); continue; }
      item.status = 'scripted'; item.planned_at = now.toISOString(); delete item.video_hash;
      // A new script has not been checked: drop every verdict and note that belonged to the old one, so the checkers read it again.
      Object.assign(item, { reviews: {}, design_feedback: null, blockedReason: null });
      if (existing) store.updateLedgerItem(key, item); else store.addLedgerItem(item);
      accepted.push(key);
      continue;
    }
    const f = registry.get(item.format);
    if (!f) problems.push(`format "${item.format}" does not exist`);
    else if (['retired', 'candidate'].includes(f.status)) problems.push(`format "${item.format}" is ${f.status} and cannot be posted`);
    const sc = cfg.slots.find(s => s.id === slot.slotId);
    if (f && f.status === 'trial' && !sc.experiment && f.id !== item.format) problems.push('trial formats may only go in non-experiment slots when the brief suggested them');

    if (item.hasMaths) {
      if (!Array.isArray(item.mathChecks) || !item.mathChecks.length) problems.push('hasMaths but no mathChecks supplied');
      else { const r = await mathRunner(item.mathChecks); if (r.ok) item.mathsVerified = true; else problems.push(`maths check failed: ${r.error || JSON.stringify(r.results.filter(x => !x.ok).map(x => x.check))}`); }
    }
    item.scheduledAt = slot.scheduledAt.toISOString();
    const v = validateItem(item, { ...slot, experiment: sc.experiment }, brand);
    problems.push(...v.problems);
    // Voice budget: ElevenLabs charges one credit per spoken character, so cap each Reel's script (the longer allowance is for the experiment slot).
    const spoken = String(item.script || '').replace(/\*/g, '').length;
    if (sc.maxScriptChars && spoken > sc.maxScriptChars) problems.push(`script is ${spoken} spoken characters; this slot allows ${sc.maxScriptChars} (about ${Math.round(sc.maxScriptChars / 13)}s of speech). Shorten it.`);
    const history = store.ledger().items.filter(i => i.status !== 'blocked' && i.slot_key !== key);
    const rep = checkAntiRepetition(item, history, cfg);
    problems.push(...rep.reasons);
    if (problems.length) { rejected.push({ slot_key: key, problems }); continue; }
    item.video_hash = videoHash(item); item.status = 'planned'; item.planned_at = now.toISOString();
    if (existing) store.updateLedgerItem(key, item); else store.addLedgerItem(item);
    accepted.push(key);
  }
  return { accepted, rejected, warnings };
}
