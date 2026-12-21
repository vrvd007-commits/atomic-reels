import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { daySchedule, addDays, localDate } from '../src/core/time.js';
import { tick } from '../src/pipeline/tick.js';
import { Store } from '../src/core/state.js';
import { FileLease } from '../src/core/lease.js';
import { MetaPublisher } from '../src/publish/meta.js';
import { sampleItem } from '../src/samples.js';
import { checkScript, checkDesign } from '../src/agent/checks.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));
const ids = d => daySchedule(d, cfg).map(s => s.slotId);

test('one-off slot S5 (onlyDate) exists on 2026-12-21 only; S1 to S4 are unchanged every day', () => {
  assert.deepEqual(ids('2026-12-21'), ['S1', 'S2', 'S3', 'S4', 'S5']);
  for (const d of ['2026-12-19', '2026-12-20', '2026-12-22', '2026-12-23', '2027-01-04']) assert.deepEqual(ids(d), ['S1', 'S2', 'S3', 'S4'], d);
  const s = daySchedule('2026-12-21', cfg);
  assert.equal(localDate(s[4].scheduledAt, cfg.timezone), '2026-12-21');
  assert.equal(s[4].scheduledAt.toISOString(), '2026-12-21T09:00:00.000Z', '20:00 AEDT');
  assert.equal(s[4].experiment, true);
  assert.ok(s[3].scheduledAt < s[4].scheduledAt);
  const c = Object.fromEntries(cfg.slots.map(x => [x.id, x]));
  assert.deepEqual([c.S1.time, c.S2.time, c.S3.time, c.S4.time], ['07:30', '12:30', '16:00', '19:30']);
  assert.equal(c.S5.renderLeadDays, 0); assert.equal(c.S5.maxScriptChars, 450); assert.deepEqual(c.S5.durationSec, [20, 45]);
});

test('S5 gets the same script and design checks as the other slots (newsletter, closing card, experiment fields)', () => {
  const s5 = cfg.slots.find(s => s.id === 'S5');
  const noNews = checkScript({ ...sampleItem, script: 'Most students lose marks on this one step every single exam and never notice why it keeps happening to them again.' }, s5, brand);
  assert.match(noNews.problems.join(), /newsletter/);
  assert.match(checkScript({ ...sampleItem, script: `${sampleItem.script} ${'x'.repeat(460)}` }, s5, brand).problems.join(), /allows 450/);
  const registry = { get: () => ({ id: 'f', status: 'active', variants: [], designElements: [] }) };
  const d = checkDesign({ format: 'f', params: {}, cta: { sub: 'nothing here' } }, { slotCfg: s5, registry, brand });
  assert.match(d.problems.join(), /closing card must show/);
  assert.match(d.problems.join(), /experiment missing experiment_id/);
});

test('tick: S5 renders only on its own day (lead 0), then posts at 20:00 with the phone "Posted" message', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-s5-'));
  const store = new Store(dir); const lease = new FileLease(dir);
  let n = 0;
  const fetchImpl = async (url, init = {}) => { const p = new URL(url).pathname.replace(/^\/v[\d.]+\//, '');
    const j = b => ({ ok: true, status: 200, json: async () => b });
    if (p.endsWith('content_publishing_limit')) return j({ data: [{ quota_usage: 0, config: { quota_total: 100 } }] });
    if (p.endsWith('/media_publish')) return j({ id: `media${++n}` });
    if (p.endsWith('/media')) return j({ id: `c${n + 1}` });
    return j({ status_code: 'FINISHED' }); };
  const publisher = new MetaPublisher({ igUserId: '1', token: 't', fetchImpl, sleep: async () => {}, retryCfg: cfg.retry });
  const rendered = [];
  const produce = async (it, { slotKey }) => { rendered.push(slotKey); return { out: `/tmp/${slotKey}.mp4`, durationSec: 15, voice: { engine: 'piper' }, spec: { ok: true, problems: [] } }; };
  const uploader = { put: async (_f, key) => `https://cdn.example/${key}` };
  const exp = { is_experiment: true, experiment_id: 'Methods-2026-Q1-trap-AI-5', hypothesis: 'h', visual_variant: 'v' };
  const slot = daySchedule('2026-12-21', cfg).find(s => s.slotId === 'S5');
  store.addLedgerItem({ ...sampleItem, ...exp, slot_key: slot.key, scheduledAt: slot.scheduledAt.toISOString(), hook_structure: 'hs-s5', format: 'fmt-S5', script: `${sampleItem.script} S5` });
  const run = now => tick({ store, lease, publisher, produce, uploader, cfg, brand, runnerId: 'neo', now: () => now });

  const r = await run(new Date('2026-12-21T09:01:00Z')); // 20:01 AEDT
  assert.ok(rendered.includes('2026-12-21-S5'), 'rendered on its own day');
  assert.deepEqual(r.events.filter(x => x.outcome === 'PUBLISHED').map(x => x.slot), ['2026-12-21-S5']);
  assert.ok(r.alerts.some(a => a.level === 'posted' && a.text.includes('2026-12-21-S5')), 'phone message on post');
});

test('tick: S5 is not rendered the day before (renderLeadDays 0)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-s5b-'));
  const store = new Store(dir); const lease = new FileLease(dir);
  const rendered = [];
  const produce = async (it, { slotKey }) => { rendered.push(slotKey); return { out: `/tmp/${slotKey}.mp4`, durationSec: 15, voice: { engine: 'piper' }, spec: { ok: true, problems: [] } }; };
  const uploader = { put: async (_f, key) => `https://cdn.example/${key}` };
  const exp = { is_experiment: true, experiment_id: 'Methods-2026-Q1-trap-AI-5', hypothesis: 'h', visual_variant: 'v' };
  const slot = daySchedule('2026-12-21', cfg).find(s => s.slotId === 'S5');
  store.addLedgerItem({ ...sampleItem, ...exp, slot_key: slot.key, scheduledAt: slot.scheduledAt.toISOString(), hook_structure: 'hs-s5', format: 'fmt-S5', script: `${sampleItem.script} S5` });
  const publisher = {};
  await tick({ store, lease, publisher, produce, uploader, cfg, brand, runnerId: 'neo', now: () => new Date('2026-12-20T09:00:00Z') }); // 20:00 on 20 Dec
  assert.ok(!rendered.includes('2026-12-21-S5'));
  assert.equal(addDays('2026-12-21', 1), '2026-12-22');
});
