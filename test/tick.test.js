import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tick } from '../src/pipeline/tick.js';
import { Store } from '../src/core/state.js';
import { FileLease } from '../src/core/lease.js';
import { MetaPublisher } from '../src/publish/meta.js';
import { sampleItem } from '../src/samples.js';
import { daySchedule } from '../src/core/time.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));

const exp = { is_experiment: true, experiment_id: 'Methods-2026-Q1-trap-AI-1', hypothesis: 'h', visual_variant: 'v' };
function item(date, slotId, over = {}) {
  const slot = daySchedule(date, cfg).find(s => s.slotId === slotId);
  return { ...sampleItem, slot_key: slot.key, scheduledAt: slot.scheduledAt.toISOString(), hook_structure: `hs-${date.slice(-2)}${slotId}`, format: `fmt-${slotId}`, script: `${sampleItem.script} ${slot.key}`, ...(slotId === 'S4' ? exp : {}), ...over };
}
function env(now) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-t-'));
  const store = new Store(dir); const lease = new FileLease(dir);
  const calls = [];
  let n = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url); const p = u.pathname.replace(/^\/v[\d.]+\//, ''); calls.push(`${init.method || 'GET'} ${p}`);
    const j = (b, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => b });
    if (p.endsWith('content_publishing_limit')) return j({ data: [{ quota_usage: 0, config: { quota_total: 100 } }] });
    if (p.endsWith('/media_publish')) return j({ id: `media${++n}` });
    if (p.endsWith('/media')) return j({ id: `c${n + 1}` });
    return j({ status_code: 'FINISHED' });
  };
  const publisher = new MetaPublisher({ igUserId: '1', token: 't', fetchImpl, sleep: async () => {}, retryCfg: cfg.retry });
  const rendered = [];
  const produce = async (it, { slotKey }) => { rendered.push(slotKey); return { out: `/tmp/${slotKey}.mp4`, durationSec: 15, voice: { engine: 'piper' }, spec: { ok: true, problems: [] } }; };
  const uploader = { put: async (_f, key) => `https://cdn.example/${key}` };
  const run = (extra = {}) => tick({ store, lease, publisher, produce, uploader, cfg, brand, runnerId: 'neo', now: () => now, ...extra });
  return { store, run, rendered, calls };
}
const NOW = new Date('2026-12-19T20:35:00Z'); // 07:35 Melbourne on Sat 20 Dec

test('renders ahead only inside each slot window, and publishes the due slot', async () => {
  const e = env(NOW);
  for (const d of ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']) for (const s of ['S1', 'S2', 'S3', 'S4']) e.store.addLedgerItem(item(d, s));
  const r = await e.run();
  assert.ok(e.rendered.includes('2026-12-20-S1'));
  assert.ok(e.rendered.includes('2026-12-21-S1'), 'every slot renders one day ahead (renderLeadDays 1)');
  assert.ok(!e.rendered.includes('2026-12-22-S1'), 'but not two');
  assert.ok(e.rendered.includes('2026-12-21-S4'), 'experiment slot renders 1 day ahead');
  assert.ok(!e.rendered.includes('2026-12-22-S4'));
  assert.deepEqual(r.events.filter(x => x.outcome === 'PUBLISHED').map(x => x.slot), ['2026-12-20-S1']);
});

test('running the tick again does not repost or re-render', async () => {
  const e = env(NOW);
  e.store.addLedgerItem(item('2026-12-20', 'S1'));
  await e.run(); const posts = e.calls.filter(c => c.endsWith('/media_publish')).length; const renders = e.rendered.length;
  await e.run();
  assert.equal(e.calls.filter(c => c.endsWith('/media_publish')).length, posts);
  assert.equal(e.rendered.length, renders);
});

test('unverified maths is never rendered: the slot is swapped for a verified fallback Reel and still posts (nothing is blocked)', async () => {
  const e = env(NOW);
  e.store.addLedgerItem(item('2026-12-20', 'S1', { mathsVerified: false, mathChecks: undefined }));
  const r = await e.run();
  const it = e.store.ledger().items.find(i => i.slot_key === '2026-12-20-S1');
  assert.notEqual(it.status, 'blocked');
  assert.ok(it.fallback_id, 'swapped to a fallback Reel');
  assert.ok(!it.hasMaths || it.mathsVerified === true, 'any maths in the replacement is verified');
  assert.match(r.alerts.map(a => a.text).join('\n'), /maths answer could not be verified/);
  assert.ok(r.events.some(x => x.slot === '2026-12-20-S1' && x.outcome === 'PUBLISHED'));
});

test('back-to-back identical hook structure is waived: the Reel posts and the phone alert names the failed check', async () => {
  const e = env(NOW);
  e.store.addLedgerItem(item('2026-12-20', 'S1'));
  e.store.addLedgerItem(item('2026-12-20', 'S2', { hook_structure: 'hs-20S1', format: 'fmt-S2' }));
  await e.run(); // S1 published, S2 rendered ahead with the repeated hook structure waived
  const r = await e.run({ now: () => new Date('2026-12-20T01:35:00Z') });
  assert.ok(r.events.some(x => x.slot === '2026-12-20-S2' && x.outcome === 'PUBLISHED'));
  assert.ok(r.alerts.some(a => a.level === 'posted' && /Posted despite failed check: .*repeats the previous post/.test(a.text)));
});

test('a due slot with nothing planned gets a fallback Reel and posts; the others carry on', async () => {
  const e = env(NOW);
  e.store.addLedgerItem(item('2026-12-20', 'S2')); // S1 has no content and is due now (07:35, slot 07:30)
  const r = await e.run();
  assert.equal(e.store.getSlot('2026-12-20-S1').status, 'PUBLISHED');
  assert.ok(e.store.ledger().items.find(i => i.slot_key === '2026-12-20-S1').fallback_id);
  assert.ok(r.alerts.some(a => a.level === 'posted' && /2026-12-20-S1.*Posted despite failed check: replaced with a fallback Reel/.test(a.text)));
  assert.ok(!e.store.ledger().items.some(i => i.slot_key === '2026-12-20-S3'), 'a slot hours away is left for the Content agent, not filled early');
});

test('one slot failing to render does not stop the next', async () => {
  const e = env(NOW);
  e.store.addLedgerItem(item('2026-12-20', 'S1')); e.store.addLedgerItem(item('2026-12-20', 'S2'));
  let first = true;
  const produce = async (it, { slotKey }) => { if (first) { first = false; throw new Error('chrome crashed'); } return { out: '/tmp/x.mp4', durationSec: 15, voice: { engine: 'piper' }, spec: { ok: true, problems: [] } }; };
  const r = await e.run({ produce, now: () => new Date('2026-12-20T01:35:00Z') });
  assert.ok(r.alerts.some(a => /chrome crashed/.test(a.text)));
  assert.ok(r.events.some(x => x.slot === '2026-12-20-S2' && x.outcome === 'PUBLISHED'));
});

test('a video that fails the spec check is not uploaded or posted', async () => {
  const e = env(NOW);
  e.store.addLedgerItem(item('2026-12-20', 'S1'));
  let uploaded = false;
  const r = await e.run({ produce: async () => ({ out: '/tmp/a.mp4', durationSec: 15, spec: { ok: false, problems: ['no audio'] } }), uploader: { put: async () => { uploaded = true; return 'x'; } } });
  assert.equal(uploaded, false);
  assert.ok(r.alerts.some(a => /spec check/.test(a.text)));
});

test('a due slot whose render keeps failing is given up after 3 hours, not retried forever', async () => {
  const day = '2026-12-20', slot = daySchedule(day, cfg).find(s => s.slotId === 'S1');
  const late = new Date(slot.scheduledAt.getTime() + 4 * 3600000);
  const e = env(late); e.store.addLedgerItem(item(day, 'S1', { status: 'planned' }));
  const r = await e.run({ produce: async () => { throw new Error('Voice problem'); } });
  assert.ok(r.events.some(x => x.slot === slot.key && x.outcome === 'MISSED_AFTER_ERRORS'));
  assert.equal(e.store.getSlot(slot.key).status, 'MISSED');
  const soon = new Date(slot.scheduledAt.getTime() + 10 * 60000);
  const e2 = env(soon); e2.store.addLedgerItem(item(day, 'S1', { status: 'planned' }));
  const r2 = await e2.run({ produce: async () => { throw new Error('Voice problem'); } });
  assert.ok(r2.events.some(x => x.slot === slot.key && x.outcome === 'ERROR'), 'an early failure is just retried');
});
