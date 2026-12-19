import { daySchedule, localDate, addDays } from '../core/time.js';
import { validateItem, checkAntiRepetition, videoHash } from '../core/rules.js';
import { publishSlot } from './publishSlot.js';

/**
 * One pass of the pipeline. Safe to run every few minutes from either runner: every step is idempotent.
 *   1. For each upcoming slot inside its render window: validate the planned item, check repetition, render, upload.
 *   2. For each slot that is due: publish (lease + crash-safe state machine in publishSlot).
 * A problem with one slot never stops the others. Returns what happened and the alerts to send.
 */
export async function tick({ store, lease, publisher, produce, uploader, cfg, brand, runnerId, now = () => new Date(), leaseTtlSec = 900, onState }) {
  const alerts = []; const events = [];
  const nowD = now();
  const today = localDate(nowD, cfg.timezone);
  const maxLead = Math.max(...cfg.slots.map(s => s.renderLeadDays ?? 1));

  // Neighbours for the repetition rules are everything PLANNED (not just posted), minus anything blocked.
  const history = () => store.ledger().items.filter(i => i.status !== 'blocked');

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
          if (due) {
            store.upsertSlot(slot.key, { key: slot.key, status: state?.status || 'PENDING', scheduledAt: slot.scheduledAt.toISOString() });
            store.transition(slot.key, 'MISSED', { error: 'no content was planned for this slot' });
            store.appendPublishLog({ slot_key: slot.key, date, slot_id: slot.slotId, status: 'MISSED', runner: runnerId, scheduled_at: slot.scheduledAt.toISOString(), error: 'no content planned' });
            alerts.push({ level: 'warn', text: `Slot ${slot.key} had no planned content and was skipped` });
            events.push({ slot: slot.key, outcome: 'MISSED_NO_CONTENT' });
          }
          continue;
        }
        if (item.status === 'blocked') continue;

        // ---- validate and render ahead ----
        if (!item.videoUrl) {
          const v = validateItem(item, slot, brand);
          const rep = checkAntiRepetition({ ...item, scheduledAt: slot.scheduledAt.toISOString() }, history().filter(h => h.slot_key !== slot.key), cfg);
          if (!v.ok || !rep.ok) {
            const why = [...v.problems, ...rep.reasons].join('; ');
            store.updateLedgerItem(slot.key, { status: 'blocked', blockedReason: why });
            alerts.push({ level: 'warn', text: `Slot ${slot.key} blocked: ${why}` });
            events.push({ slot: slot.key, outcome: 'BLOCKED', why });
            continue;
          }
          const hash = item.video_hash || videoHash(item);
          const out = await produce({ ...item, video_hash: hash }, { slot: slotCfg, slotKey: slot.key });
          if (!out.spec?.ok) throw new Error(`rendered video failed the spec check: ${(out.spec?.problems || []).join('; ')}`);
          const url = await uploader.put(out.out, `reels/${slot.key}.mp4`);
          item = store.updateLedgerItem(slot.key, { status: 'rendered', video_hash: hash, videoUrl: url, durationSec: out.durationSec, voice_engine: out.voice?.engine, renderedAt: nowD.toISOString() });
          events.push({ slot: slot.key, outcome: 'RENDERED' });
        }

        // ---- publish when due ----
        if (due) {
          const r = await publishSlot({ store, lease, publisher, slot: { ...slot, experiment: slot.experiment }, item, videoUrl: item.videoUrl, runnerId, cfg, now, leaseTtlSec, onState });
          alerts.push(...r.alerts);
          events.push({ slot: slot.key, outcome: r.outcome });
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
