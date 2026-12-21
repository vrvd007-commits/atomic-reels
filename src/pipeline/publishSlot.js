import { minutesLate } from '../core/time.js';
import { MetaError, QuotaError } from '../publish/meta.js';
import { waivedReasons } from '../core/waive.js';

/**
 * Publish one slot safely. Idempotent: calling it again for a PUBLISHED, FAILED or MISSED slot does nothing,
 * so the backup runner can call it blindly after the primary. Returns { outcome, alerts[] }.
 *
 * outcome: PUBLISHED | PUBLISHED_RECOVERED | FAILED | MISSED | SKIPPED_TERMINAL | SKIPPED_HELD | SKIPPED_NOT_DUE
 */
export async function publishSlot({ store, lease, publisher, slot, item, videoUrl, runnerId, cfg, now = () => new Date(), leaseTtlSec = 900, onState = async () => {} }) {
  const alerts = [];
  const key = slot.key;
  // Phone alert for every post; checks that failed and were waived are named, so you can see what was let through.
  const waivedNote = () => { const w = waivedReasons(item || {}); return w.length ? ` Posted despite failed check: ${w.join('; ')}` : ''; };
  const existing = store.getSlot(key) || store.upsertSlot(key, { key, status: 'PENDING', scheduledAt: new Date(slot.scheduledAt).toISOString() });
  const logBase = () => ({
    slot_key: key, date: slot.date, slot_id: slot.slotId, runner: runnerId, scheduled_at: new Date(slot.scheduledAt).toISOString(),
    format: item?.format, hook_structure: item?.hook_structure, video_hash: item?.video_hash,
    is_experiment: slot.experiment ? true : false, experiment_id: item?.experiment_id, hypothesis: item?.hypothesis,
    visual_variant: item?.visual_variant, voice_engine: item?.voice_engine
  });

  if (['PUBLISHED', 'FAILED', 'MISSED'].includes(existing.status)) return { outcome: 'SKIPPED_TERMINAL', alerts };

  const late = minutesLate(slot.scheduledAt, now());
  if (late < 0) return { outcome: 'SKIPPED_NOT_DUE', alerts };

  // A slot too late to be worth posting is marked MISSED and the pipeline moves on.
  if (late > cfg.backup.missedAfterMin && (existing.status === 'PENDING' || existing.status === 'LEASED')) {
    store.transition(key, 'MISSED', { error: `${Math.round(late)} min late` });
    store.appendPublishLog({ ...logBase(), status: 'MISSED', error: `${Math.round(late)} min late` });
    alerts.push({ level: 'warn', text: `Slot ${key} missed (${Math.round(late)} min late)` });
    return { outcome: 'MISSED', alerts };
  }

  const got = await lease.acquire(key, runnerId, leaseTtlSec);
  if (!got.ok) return { outcome: 'SKIPPED_HELD', alerts, holder: got.holder };

  try {
    // Always look at Instagram first: if the caption is already live (the other runner posted, or we crashed after
    // posting but before saving), record it instead of posting a duplicate.
    const found = await publisher.findPublishedByCaption(item.caption, new Date(new Date(slot.scheduledAt).getTime() - 5 * 60000).toISOString());
    if (existing.status === 'PENDING' || existing.status === 'CONTAINER_CREATED') store.transition(key, 'LEASED', { runner: runnerId });
    else store.upsertSlot(key, { runner: runnerId }); // LEASED with an expired lease: a runner crashed before making a container. Take over.
    if (found) {
      store.transition(key, 'CONTAINER_CREATED', {});
      store.transition(key, 'PUBLISHED', { ig_media_id: found.id, recovered: true, published_at: found.timestamp });
      store.appendPublishLog({ ...logBase(), status: 'PUBLISHED', ig_media_id: found.id, container_id: existing.container_id, published_at: found.timestamp, recovered: true });
      alerts.push({ level: 'posted', text: `Posted ${key} to Instagram (already live, recorded). The Reel is live.${waivedNote()}` });
      await onState();
      return { outcome: 'PUBLISHED_RECOVERED', alerts, mediaId: found.id };
    }

    // Quota guard before creating anything.
    const q = await publisher.quota();
    if (q.usage >= q.total) throw new QuotaError(`publishing quota used (${q.usage}/${q.total})`, q.usage, q.total);

    const res = await publisher.publishReel({
      videoUrl, caption: item.caption,
      onContainer: async (id) => {
        const cur = store.getSlot(key);
        if (cur.status === 'LEASED') store.transition(key, 'CONTAINER_CREATED', { container_id: id });
        else store.upsertSlot(key, { container_id: id }); // retry made a fresh container
        await onState(); // the other runner must see this BEFORE we call media_publish
      }
    });

    const publishedAt = now().toISOString();
    store.transition(key, 'PUBLISHED', { ig_media_id: res.mediaId, published_at: publishedAt, attempts: res.attempts });
    store.appendPublishLog({ ...logBase(), status: 'PUBLISHED', ig_media_id: res.mediaId, container_id: res.containerId, published_at: publishedAt });
    alerts.push({ level: 'posted', text: `Posted ${key} to Instagram. The Reel is live.${waivedNote()}` });
    await onState();
    return { outcome: 'PUBLISHED', alerts, mediaId: res.mediaId, attempts: res.attempts };
  } catch (err) {
    const msg = err instanceof MetaError ? err.detail() : (err.message || String(err));
    const cur = store.getSlot(key);
    // Move to FAILED from whichever state we are in (LEASED or CONTAINER_CREATED both allow it).
    if (cur.status === 'LEASED' || cur.status === 'CONTAINER_CREATED' || cur.status === 'PENDING') store.transition(key, 'FAILED', { error: msg });
    store.appendPublishLog({ ...logBase(), status: 'FAILED', container_id: cur.container_id, error: msg });

    if (err instanceof MetaError && err.tokenProblem) alerts.push({ level: 'urgent', text: `Instagram token problem: ${msg}. Posting will keep failing until fixed.` });
    else if (err instanceof QuotaError) alerts.push({ level: 'warn', text: `Instagram quota reached: ${msg}` });
    else if (err instanceof MetaError && err.rateLimited) alerts.push({ level: 'warn', text: `Instagram rate limit: ${msg}` });
    else alerts.push({ level: 'warn', text: `Slot ${key} failed after ${err.attempts || 1} attempt(s): ${msg}` });
    await onState();
    return { outcome: 'FAILED', alerts, error: msg };
  } finally {
    await lease.release(key, runnerId);
  }
}
