import { daySchedule } from '../core/time.js';
import { validateItem, checkAntiRepetition, videoHash } from '../core/rules.js';
import { runMathChecks } from './mathcheck.js';
import { checkScript, DESIGN_FIELD_NAMES } from './checks.js';
import { classify, autoFix, addWaived } from '../core/waive.js';

/**
 * Takes the Content agent's plan and decides, item by item, whether it enters the ledger.
 * The agent cannot mark maths as verified itself: items with hasMaths must carry `mathChecks`, and THIS code runs them.
 * Returns {accepted[], rejected[{slot_key, problems[]}], waived[{slot_key, waived[]}]}. One bad item never blocks the others.
 *
 * POSTING RULE (docs/POSTING_RULES.md), scripts-only mode: style and content problems never reject a script. They are auto-fixed once
 * (newsletter line, caption address) and whatever remains is accepted as a waived check. Only these reject: a maths answer SymPy does not
 * confirm, a script/caption missing altogether, a slot that has passed, or a slot already posted. A rejected slot is filled by a fallback Reel.
 */
export async function ingestPlan({ store, registry, cfg, brand, plan, now = new Date(), mathRunner = runMathChecks, scriptsOnly = false }) {
  const accepted = [], rejected = [], warnings = [], waived = [];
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
      const mathsProblems = [];
      if (item.hasMaths) {
        if (!Array.isArray(item.mathChecks) || !item.mathChecks.length) mathsProblems.push('hasMaths but no mathChecks supplied');
        else { const r = await mathRunner(item.mathChecks); if (r.ok) item.mathsVerified = true; else mathsProblems.push(`maths check failed: ${r.error || JSON.stringify(r.results.filter(x => !x.ok).map(x => x.check))}`); }
      }
      const problemsBefore = () => mathsProblems;
      item.scheduledAt = slot.scheduledAt.toISOString();
      const stops = [...problems]; problems.length = 0; // slot already passed / already posted: nothing can be done about those
      const others = store.ledger().items.filter(i => i.slot_key !== key);
      const qualityProblems = it => {
        const out = [...checkScript(it, sc0, brand).problems];
        for (const f of ['script', 'caption', 'hook_structure', 'subject', 'hook']) if (!it[f]) out.push(`missing ${f}`);
        const hooks = others.filter(o => new Date(o.scheduledAt) > new Date(now - 14 * 86400000) && o.hook && o.hook.trim().toLowerCase() === String(it.hook || '').trim().toLowerCase());
        if (hooks.length) out.push(`hook already used in ${hooks[0].slot_key}`);
        const prev = others.filter(o => new Date(o.scheduledAt) < slot.scheduledAt).sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt))[0];
        if (cfg.antiRepetition?.noBackToBackHookStructure && prev && prev.hook_structure === it.hook_structure) out.push(`hook structure "${it.hook_structure}" repeats the previous post`);
        return out;
      };
      let q = [...problemsBefore(item), ...qualityProblems(item)];
      if (item.script && item.caption) { const fx = autoFix(item, brand); if (fx.fixes.length) { Object.assign(item, { script: fx.item.script, caption: fx.item.caption, auto_fixes: fx.fixes }); q = [...problemsBefore(item), ...qualityProblems(item)]; } }
      const c = classify(q);
      stops.push(...c.maths, ...c.unrenderable);
      if (stops.length) { rejected.push({ slot_key: key, problems: stops }); continue; }
      if (c.soft.length) { item.waived_checks = addWaived(item, c.soft); waived.push({ slot_key: key, waived: c.soft }); }
      const sv = checkScript(item, sc0, brand); if (sv.warnings.length) warnings.push({ slot_key: key, warnings: sv.warnings });
      item.status = 'scripted'; item.planned_at = now.toISOString(); delete item.video_hash;
      if (existing) store.replaceLedgerItem(key, item); else store.addLedgerItem(item); // a rewritten script starts clean: old reviews, waivers and block reasons do not carry over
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
    const history = store.ledger().items.filter(i => i.slot_key !== key);
    const rep = checkAntiRepetition(item, history, cfg);
    problems.push(...rep.reasons);
    if (problems.length) { rejected.push({ slot_key: key, problems }); continue; }
    item.video_hash = videoHash(item); item.status = 'planned'; item.planned_at = now.toISOString();
    if (existing) store.updateLedgerItem(key, item); else store.addLedgerItem(item);
    accepted.push(key);
  }
  return { accepted, rejected, warnings, waived };
}
