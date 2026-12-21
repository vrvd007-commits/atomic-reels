// One-off: publish specific failed slots now, through the normal publish path.
// Uses the live runner's code and state. Skips anything already published, and the publisher checks
// Instagram for the same caption first, so a Reel that is already live is recorded, not posted twice.
// Usage: node repost-failed.mjs <slot-key> [<slot-key> ...] --go   (without --go it only prints the plan)
import { buildFromEnv } from '/Users/vineysharma/atomic-reels/src/runner.js';
import { publishSlot } from '/Users/vineysharma/atomic-reels/src/pipeline/publishSlot.js';

const keys = process.argv.slice(2).filter(a => !a.startsWith('--'));
const go = process.argv.includes('--go');
if (!keys.length) { console.error('Give at least one slot key, e.g. 2026-12-21-S1'); process.exit(1); }

const ctx = await buildFromEnv();
const { store, sync, lease, publisher, cfg, runnerId, notify } = ctx;
if (sync) await sync.pull();
const onState = async () => { if (sync) await sync.push(); };

const plan = keys.map(key => {
  const st = store.getSlot(key);
  const item = store.ledger().items.find(i => i.slot_key === key);
  let why = null;
  if (!st) why = 'no slot record';
  else if (st.status === 'PUBLISHED') why = 'already PUBLISHED, skipping';
  else if (!item) why = 'no content in the ledger';
  else if (!item.videoUrl) why = 'no rendered video';
  else if (!item.caption) why = 'no caption';
  return { key, st, item, why };
});
for (const p of plan) console.log(`${p.key}: status=${p.st?.status ?? '-'} ${p.why ? '-> SKIP: ' + p.why : '-> will publish "' + (p.item.hook || '').slice(0, 60) + '"'}`);
if (!go) { console.log('Plan only. Add --go to publish.'); process.exit(0); }

for (const p of plan) {
  if (p.why) continue;
  const now = new Date();
  // Put the slot back to PENDING, due now, so it is not treated as late.
  store.upsertSlot(p.key, { key: p.key, status: 'PENDING', scheduledAt: now.toISOString(), error: undefined, updatedAt: now.toISOString() });
  await onState();
  const slot = { key: p.key, date: p.key.slice(0, 10), slotId: p.key.split('-').pop(), scheduledAt: now, experiment: false };
  try {
    const r = await publishSlot({ store, lease, publisher, slot, item: p.item, videoUrl: p.item.videoUrl, runnerId, cfg, now: () => new Date(), onState });
    console.log(`${p.key}: ${r.outcome}${r.error ? ' - ' + r.error : ''}`);
    await notify([...(r.alerts || []), { level: r.outcome.startsWith('PUBLISHED') ? 'posted' : 'warn', text: `Retry of ${p.key}: ${r.outcome}${r.error ? ' (' + r.error + ')' : ''}` }]);
  } catch (err) {
    console.error(`${p.key}: crashed - ${err.message}`);
    await notify([{ level: 'warn', text: `Retry of ${p.key} crashed: ${err.message}` }]);
  }
}
if (sync) await sync.push();
console.log('Done.');
