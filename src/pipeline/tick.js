import { daySchedule, localDate, addDays } from '../core/time.js';
import { validateItem, checkAntiRepetition, videoHash } from '../core/rules.js';
import { publishSlot } from './publishSlot.js';
import { checkRender, checkPost, checkScript } from '../agent/checks.js';
import { runMathChecks } from '../agent/mathcheck.js';
import { classify, autoFix, addWaived } from '../core/waive.js';
import { buildFallback, designFromLesson } from '../core/fallback.js';

/**
 * POSTING RULE (docs/POSTING_RULES.md): a failed check never stops a slot from posting. Only the maths rule is hard.
 *   - a style or content problem is auto-fixed once; if it still fails it is WAIVED: recorded on the item (waived_checks), shown in the
 *     phone alert and the health report, and the Reel posts anyway. Nothing is ever marked blocked.
 *   - a slot with no usable script gets a safe fallback Reel.
 *   - unverified maths is fixed (re-verified) or swapped for a different question before it can render.
 *
 * One pass of the pipeline. Safe to run every few minutes from either runner: every step is idempotent.
 *   1. For each upcoming slot inside its render window: validate the planned item, check repetition, render, upload.
 *   2. For each slot that is due: publish (lease + crash-safe state machine in publishSlot).
 * A problem with one slot never stops the others. Returns what happened and the alerts to send.
 */
export async function tick({ store, lease, publisher, produce, uploader, cfg, brand, runnerId, now = () => new Date(), leaseTtlSec = 900, onState, designer = null, inspect = null, registry = null, mathRunner = runMathChecks }) {
  const alerts = []; const events = [];
  const nowD = now();
  // Design step fallback: any script still waiting for a design when its render window opens is dressed by plain code.
  if (designer) {
    try { const r = await designer(nowD); for (const k of r?.accepted || []) events.push({ slot: k, outcome: 'DESIGNED_BY_FALLBACK' });
      for (const u of r?.unresolved || []) alerts.push({ level: 'warn', text: `Slot ${u} has a script but no design and the fallback could not build one. Run the Design agent.` });
      for (const x of r?.rejected || []) alerts.push({ level: 'warn', text: `Slot ${x.slot_key} fallback design rejected: ${x.problems.join('; ')}` });
    } catch (e) { alerts.push({ level: 'warn', text: `Design fallback failed: ${e.message}` }); }
  }
  const today = localDate(nowD, cfg.timezone);
  const maxLead = Math.max(...cfg.slots.map(s => s.renderLeadDays ?? 1));

  // Neighbours for the repetition rules are everything PLANNED (not just posted).
  const history = () => store.ledger().items;

  // Swap a slot's whole item for a safe fallback Reel. Returns the new item, or throws if even the bank cannot supply one.
  const swapToFallback = async (slot, old, reason) => {
    const fb = await buildFallback({ slotKey: slot.key, scheduledAt: slot.scheduledAt, store, cfg, registry, now: nowD, mathRunner, reason });
    if (!fb) throw new Error(`no fallback Reel could be built (${reason})`);
    const waived = addWaived({ waived_checks: [] }, [`replaced with a fallback Reel: ${reason}`]);
    const next = store.replaceLedgerItem(slot.key, { ...fb, ...(old?.hook ? { replaced_hook: old.hook } : {}), waived_checks: waived });
    alerts.push({ level: 'warn', text: `Slot ${slot.key}: ${reason}. Posting a safe fallback Reel instead so the slot is not empty.` });
    events.push({ slot: slot.key, outcome: 'FALLBACK_REEL', why: reason });
    return next;
  };

  for (let d = 0; d <= maxLead; d++) {
    const date = addDays(today, d);
    for (const slot of daySchedule(date, cfg)) {
      if (cfg.launchAt && slot.scheduledAt < new Date(cfg.launchAt)) continue; // before go-live: not a missed slot
      const slotCfg = cfg.slots.find(s => s.id === slot.slotId);
      const lead = slotCfg.renderLeadDays ?? 1;
      const state = store.getSlot(slot.key);
      if (state && ['PUBLISHED', 'FAILED', 'MISSED'].includes(state.status)) continue;
      const due = slot.scheduledAt <= nowD;
      if (d > lead && !due) continue;

      let item = store.ledger().items.find(i => i.slot_key === slot.key);
      try {
        // ---- plan check ----
        if (!item) {
          // No script at all: a fallback Reel fills the slot, but only once the slot is close (fallbackLeadHours, default 6), so the
          // Content agent keeps its chance to plan it. Only if even a fallback is impossible is the slot given up.
          if (!due && (slot.scheduledAt - nowD) / 3600000 > (cfg.fallbackLeadHours ?? 6)) continue;
          try { item = await swapToFallback(slot, null, 'no script was planned for this slot'); }
          catch (e) {
            if (due) {
              store.upsertSlot(slot.key, { key: slot.key, status: state?.status || 'PENDING', scheduledAt: slot.scheduledAt.toISOString() });
              store.transition(slot.key, 'MISSED', { error: e.message });
              store.appendPublishLog({ slot_key: slot.key, date, slot_id: slot.slotId, status: 'MISSED', runner: runnerId, scheduled_at: slot.scheduledAt.toISOString(), error: e.message });
              alerts.push({ level: 'urgent', text: `Slot ${slot.key} had no content and no fallback Reel could be built: ${e.message}` });
              events.push({ slot: slot.key, outcome: 'MISSED_NO_CONTENT' });
            }
            continue;
          }
        }
        // Items an older version of the pipeline marked blocked are released: a review or rule failure never holds a Reel.
        if (item.status === 'blocked') {
          item = store.updateLedgerItem(slot.key, { status: item.format ? 'planned' : 'scripted', waived_checks: addWaived(item, [item.blockedReason ? `released from block: ${item.blockedReason}` : 'released from block']), blockedReason: null });
          events.push({ slot: slot.key, outcome: 'UNBLOCKED' });
        }
        // A script nobody has designed by now is dressed by code straight from its lesson; with no lesson it is swapped for a fallback Reel.
        if (item.status === 'scripted') {
          const dressed = designFromLesson(item, { store, cfg, registry });
          if (dressed) { item = store.updateLedgerItem(slot.key, dressed); events.push({ slot: slot.key, outcome: 'DESIGNED_BY_POSTING_FALLBACK' }); }
          else item = await swapToFallback(slot, item, 'the script could not be designed');
        }

        // ---- validate and render ahead ----
        if (!item.videoUrl) {
          const problemsOf = it => [...new Set([...validateItem(it, slot, brand).problems, ...checkAntiRepetition({ ...it, scheduledAt: slot.scheduledAt.toISOString() }, history().filter(h => h.slot_key !== slot.key), cfg).reasons, ...checkScript(it, slotCfg, brand).problems])];
          let problems = problemsOf(item);
          if (problems.length) {
            // 1. auto-fix once (the missing newsletter line, the caption address, stray markers)
            const fx = autoFix(item, brand);
            if (fx.fixes.length) { item = store.updateLedgerItem(slot.key, { script: fx.item.script, caption: fx.item.caption, video_hash: null, auto_fixes: [...(item.auto_fixes || []), ...fx.fixes] }); problems = problemsOf(item); }
            let { maths, unrenderable, soft } = classify(problems);
            // 2. the ONE hard rule: maths must be verified. Re-check it; if it still fails, swap in a different question.
            if (maths.length) {
              const r = item.hasMaths && item.mathChecks?.length ? await mathRunner(item.mathChecks) : { ok: false };
              if (r.ok) item = store.updateLedgerItem(slot.key, { mathsVerified: true });
              else item = await swapToFallback(slot, item, `maths answer could not be verified (${maths.join('; ')})`);
              problems = problemsOf(item); ({ maths, unrenderable, soft } = classify(problems));
            }
            // 3. nothing to render: fallback Reel
            if (unrenderable.length) { item = await swapToFallback(slot, item, `the item cannot be rendered (${unrenderable.join('; ')})`); problems = problemsOf(item); ({ maths, unrenderable, soft } = classify(problems)); }
            if (maths.length || unrenderable.length) throw new Error(`fallback Reel still failed a hard check: ${[...maths, ...unrenderable].join('; ')}`);
            // 4. everything else is waived: logged, shown on the phone and in the health report, and the Reel posts anyway
            if (soft.length) {
              item = store.updateLedgerItem(slot.key, { waived_checks: addWaived(item, soft) });
              events.push({ slot: slot.key, outcome: 'CHECKS_WAIVED', why: soft.join('; ') });
            }
          }
          const hash = item.video_hash || videoHash(item);
          const out = await produce({ ...item, video_hash: hash }, { slot: slotCfg, slotKey: slot.key });
          if (!out.spec?.ok) throw new Error(`rendered video failed the spec check: ${(out.spec?.problems || []).join('; ')}`);
          // Render checker: look inside the finished file (black frames, frozen picture, dead air, clipping, pacing) before it is allowed out.
          let renderWarnings = [], renderMeasured = null;
          if (inspect) {
            const m = await inspect(out.out, { speechFile: out.voice?.path });
            const rc = checkRender(m, { slotCfg, scriptChars: String(item.script || '').replace(/\*/g, '').length });
            if (!rc.ok) throw new Error(`render check failed: ${rc.problems.join('; ')}`);
            renderWarnings = rc.warnings; renderMeasured = m;
          }
          const url = await uploader.put(out.out, `reels/${slot.key}.mp4`);
          item = store.updateLedgerItem(slot.key, { status: 'rendered', video_hash: hash, videoUrl: url, durationSec: out.durationSec, voice_engine: out.voice?.engine, renderedAt: nowD.toISOString(), render_warnings: renderWarnings, render_checked: !!inspect });
          events.push({ slot: slot.key, outcome: 'RENDERED' });
        }

        // ---- publish when due ----
        if (due) {
          const r = await publishSlot({ store, lease, publisher, slot: { ...slot, experiment: slot.experiment }, item, videoUrl: item.videoUrl, runnerId, cfg, now, leaseTtlSec, onState });
          alerts.push(...r.alerts);
          events.push({ slot: slot.key, outcome: r.outcome });
          // Post checker: after a publish, confirm the record matches what was planned.
          if (r.outcome === 'PUBLISHED') {
            const pc = checkPost({ item: store.ledger().items.find(i => i.slot_key === slot.key), slotState: store.getSlot(slot.key) });
            if (!pc.ok) alerts.push({ level: 'warn', text: `Post check for ${slot.key}: ${pc.problems.join('; ')}` });
          }
        }
      } catch (err) {
        const lateH = (nowD - slot.scheduledAt) / 3600000;
        if (due && lateH > (cfg.giveUpAfterHours ?? 3)) {
          store.upsertSlot(slot.key, { key: slot.key, status: state?.status || 'PENDING', scheduledAt: slot.scheduledAt.toISOString() });
          store.transition(slot.key, 'MISSED', { error: err.message });
          store.appendPublishLog({ slot_key: slot.key, date, slot_id: slot.slotId, status: 'MISSED', runner: runnerId, scheduled_at: slot.scheduledAt.toISOString(), error: err.message });
          alerts.push({ level: 'warn', text: `Slot ${slot.key} was given up after ${Math.round(lateH)} h: ${err.message}` });
          events.push({ slot: slot.key, outcome: 'MISSED_AFTER_ERRORS', error: err.message });
        } else {
          alerts.push({ level: 'warn', text: `Slot ${slot.key}: ${err.message}` });
          events.push({ slot: slot.key, outcome: 'ERROR', error: err.message });
        }
      }
    }
  }
  return { events, alerts };
}
