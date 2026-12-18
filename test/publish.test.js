import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MetaPublisher, MetaError } from '../src/publish/meta.js';
import { publishSlot } from '../src/pipeline/publishSlot.js';
import { Store } from '../src/core/state.js';
import { FileLease } from '../src/core/lease.js';
import { daySchedule } from '../src/core/time.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reels-p-'));

/** A scriptable fake of the Graph API. `plan` decides how each call behaves. */
function fakeGraph(plan = {}) {
  const calls = [];
  let containers = 0;
  const media = plan.existingMedia || [];
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const impl = async (url, init = {}) => {
    const u = new URL(url);
    const p = u.pathname.replace(/^\/v[\d.]+\//, '');
    const method = init.method || 'GET';
    calls.push(`${method} ${p}`);
    if (p.endsWith('/content_publishing_limit')) return json(200, { data: [{ quota_usage: plan.quotaUsage ?? 3, config: { quota_total: 100 } }] });
    if (p.endsWith('/media_publish')) {
      if (plan.publishError) return json(400, { error: plan.publishError });
      const id = `media-${calls.length}`;
      media.unshift({ id, caption: plan.caption, timestamp: new Date().toISOString() });
      return json(200, { id });
    }
    if (p.endsWith('/media') && method === 'POST') {
      containers++;
      const err = plan.createErrors?.shift();
      if (err) return json(400, { error: err });
      return json(200, { id: `c${containers}` });
    }
    if (p.endsWith('/media') && method === 'GET') return json(200, { data: media });
    if (/^c\d+$/.test(p)) {
      const st = plan.statuses?.shift() || 'FINISHED';
      return json(200, { status_code: st });
    }
    return json(404, { error: { message: `unexpected ${method} ${p}`, code: 1 } });
  };
  return { impl, calls, get containers() { return containers; } };
}

function setup(plan, { runner = 'neo', nowIso } = {}) {
  const store = new Store(tmp());
  const lease = new FileLease(store.dir);
  const g = fakeGraph(plan);
  const sleeps = [];
  const publisher = new MetaPublisher({ igUserId: '123', token: 't', fetchImpl: g.impl, sleep: async ms => { sleeps.push(ms); }, retryCfg: cfg.retry });
  const slot = daySchedule('2026-12-19', cfg)[0];
  const item = { caption: 'Hook line\nbody\natomicacademics.com.au', format: 'whiteboard-solve', hook_structure: 'question', video_hash: 'h1' };
  if (plan) plan.caption = item.caption;
  const now = () => new Date(nowIso || new Date(slot.scheduledAt.getTime() + 60000));
  const run = (over = {}) => publishSlot({ store, lease, publisher, slot, item, videoUrl: 'https://cdn.example/v.mp4', runnerId: runner, cfg, now, ...over });
  return { store, lease, publisher, slot, item, g, sleeps, run, now };
}

test('happy path publishes once and logs it', async () => {
  const s = setup({});
  const r = await s.run();
  assert.equal(r.outcome, 'PUBLISHED');
  assert.equal(s.store.getSlot(s.slot.key).status, 'PUBLISHED');
  assert.equal(s.g.calls.filter(c => c.endsWith('/media_publish')).length, 1);
  assert.equal(s.store.readJson('publish_log.json', []).at(-1).status, 'PUBLISHED');
});

test('container id is persisted BEFORE media_publish is called', async () => {
  const s = setup({});
  const origPublish = s.publisher.publishContainer.bind(s.publisher);
  let seen;
  s.publisher.publishContainer = async id => { seen = s.store.getSlot(s.slot.key); return origPublish(id); };
  await s.run();
  assert.equal(seen.status, 'CONTAINER_CREATED');
  assert.equal(seen.container_id, 'c1');
});

test('listed Meta error (2207076) is retried once after 60s with a fresh container', async () => {
  const s = setup({ createErrors: [{ message: 'media fetch failed', code: 9004, error_subcode: 2207076 }] });
  const r = await s.run();
  assert.equal(r.outcome, 'PUBLISHED');
  assert.equal(r.attempts, 2);
  assert.deepEqual(s.sleeps, [60000]);
});

test('container ERROR then success: one retry, fresh container', async () => {
  const s = setup({ statuses: ['ERROR', 'FINISHED'] });
  const r = await s.run();
  assert.equal(r.outcome, 'PUBLISHED');
  assert.equal(s.g.containers, 2);
});

test('two failures: slot is FAILED, nothing published, pipeline can move on', async () => {
  const s = setup({ statuses: ['ERROR', 'EXPIRED'] });
  const r = await s.run();
  assert.equal(r.outcome, 'FAILED');
  assert.equal(s.store.getSlot(s.slot.key).status, 'FAILED');
  assert.equal(s.g.calls.filter(c => c.endsWith('/media_publish')).length, 0);
  assert.equal(r.alerts.length, 1);
});

test('token error is not retried and raises an urgent alert', async () => {
  const s = setup({ createErrors: [{ message: 'Error validating access token', code: 190, type: 'OAuthException' }] });
  const r = await s.run();
  assert.equal(r.outcome, 'FAILED');
  assert.equal(r.alerts[0].level, 'urgent');
  assert.equal(s.g.containers, 1, 'no retry');
  assert.deepEqual(s.sleeps, []);
});

test('quota exhausted: no container is created, slot FAILED with a warning', async () => {
  const s = setup({ quotaUsage: 100 });
  const r = await s.run();
  assert.equal(r.outcome, 'FAILED');
  assert.equal(s.g.containers, 0);
  assert.match(r.alerts[0].text, /quota/i);
});

test('lease held by the other runner: skipped, nothing touched', async () => {
  const s = setup({}, { runner: 'github' });
  s.lease.acquire(s.slot.key, 'neo', 600);
  const r = await s.run();
  assert.equal(r.outcome, 'SKIPPED_HELD');
  assert.equal(s.g.calls.length, 0);
});

test('slot not yet due is skipped', async () => {
  const s = setup({}, { nowIso: '2026-12-18T20:00:00Z' }); // 30 min before 07:30 AEDT
  assert.equal((await s.run()).outcome, 'SKIPPED_NOT_DUE');
});

test('more than 90 minutes late: MISSED, not posted', async () => {
  const s = setup({}, { nowIso: '2026-12-18T22:30:00Z' }); // 2h after 07:30 AEDT
  const r = await s.run();
  assert.equal(r.outcome, 'MISSED');
  assert.equal(s.g.calls.length, 0);
});

test('backup runner after the primary posted: terminal state means it does nothing', async () => {
  const s = setup({});
  await s.run();
  const calls = s.g.calls.length;
  const again = await s.run({ runnerId: 'github' });
  assert.equal(again.outcome, 'SKIPPED_TERMINAL');
  assert.equal(s.g.calls.length, calls, 'no second post');
});

test('crash recovery: container made, post already live -> recorded as recovered, NOT reposted', async () => {
  const s = setup({});
  s.store.upsertSlot(s.slot.key, { key: s.slot.key, status: 'CONTAINER_CREATED', container_id: 'c9', scheduledAt: s.slot.scheduledAt.toISOString() });
  // the post exists on Instagram (primary published, then died before logging)
  s.g.impl; // eslint-disable-line no-unused-expressions
  const live = fakeGraph({ existingMedia: [{ id: 'live1', caption: s.item.caption, timestamp: new Date(s.slot.scheduledAt.getTime() + 30000).toISOString() }] });
  s.publisher.fetchImpl = live.impl;
  const r = await s.run({ runnerId: 'github' });
  assert.equal(r.outcome, 'PUBLISHED_RECOVERED');
  assert.equal(s.store.getSlot(s.slot.key).recovered, true);
  assert.equal(live.calls.filter(c => c.endsWith('/media_publish')).length, 0);
});

test('crash recovery: container made but nothing live -> backup publishes normally', async () => {
  const s = setup({});
  s.store.upsertSlot(s.slot.key, { key: s.slot.key, status: 'CONTAINER_CREATED', container_id: 'c9', scheduledAt: s.slot.scheduledAt.toISOString() });
  const r = await s.run({ runnerId: 'github' });
  assert.equal(r.outcome, 'PUBLISHED');
});

test('a runner that crashed while LEASED (no container) can be taken over', async () => {
  const s = setup({});
  s.store.upsertSlot(s.slot.key, { key: s.slot.key, status: 'LEASED', runner: 'neo', scheduledAt: s.slot.scheduledAt.toISOString() });
  const r = await s.run({ runnerId: 'github' });
  assert.equal(r.outcome, 'PUBLISHED');
});

test('MetaError classification', () => {
  assert.equal(new MetaError('x', { code: 190 }).tokenProblem, true);
  assert.equal(new MetaError('x', { code: 4 }).rateLimited, true);
  assert.equal(new MetaError('x', { code: 100 }).tokenProblem, false);
});
