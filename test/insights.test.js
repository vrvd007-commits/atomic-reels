import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InsightsCollector, collectAll, dueForMeasurement } from '../src/publish/insights.js';
import { MetaPublisher } from '../src/publish/meta.js';
import { Registry } from '../src/learn/registry.js';
import { Store } from '../src/core/state.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const NOW = new Date('2026-12-30T00:00:00Z');
const hoursAgo = h => new Date(NOW - h * 3600000).toISOString();

function fakePub(values, failFor = []) {
  const impl = async url => {
    const u = new URL(url); const metric = u.searchParams.get('metric');
    if (failFor.includes(metric)) return { ok: false, status: 400, json: async () => ({ error: { message: 'bad metric', code: 100 } }) };
    return { ok: true, status: 200, json: async () => ({ data: [{ name: metric, values: [{ value: values[metric] ?? 0 }] }] }) };
  };
  return new MetaPublisher({ igUserId: '1', token: 't', fetchImpl: impl, sleep: async () => {} });
}

test('metrics are normalised, watch time converted to seconds', async () => {
  const c = new InsightsCollector({ publisher: fakePub({ reach: 900, views: 1200, shares: 5, saved: 7, ig_reels_avg_watch_time: 6500 }) });
  const { metrics, missing } = await c.fetchMetrics('m1');
  assert.equal(metrics.reach, 900); assert.equal(metrics.saves, 7); assert.equal(metrics.avg_watch_sec, 6.5);
  assert.ok(missing.length === 0);
});

test('a metric Meta rejects loses only itself', async () => {
  const c = new InsightsCollector({ publisher: fakePub({ reach: 900, views: 1000 }, ['follows', 'saved']) });
  const { metrics, missing } = await c.fetchMetrics('m1');
  assert.equal(metrics.reach, 900); assert.equal(metrics.saves, 0);
  assert.deepEqual(missing.sort(), ['follows', 'saves'].sort().map(k => k === 'saves' ? 'saves' : k));
});

test('measurement schedule: nothing before 24h, again at 72h, frozen after 7 days', () => {
  assert.equal(dueForMeasurement({ published_at: hoursAgo(10) }, NOW), false);
  assert.equal(dueForMeasurement({ published_at: hoursAgo(30) }, NOW), true);
  assert.equal(dueForMeasurement({ published_at: hoursAgo(30), metrics: { age_hours: 30 } }, NOW), false);
  assert.equal(dueForMeasurement({ published_at: hoursAgo(80), metrics: { age_hours: 30 } }, NOW), true);
  assert.equal(dueForMeasurement({ published_at: hoursAgo(200), metrics: { age_hours: 80 } }, NOW), true);
  assert.equal(dueForMeasurement({ published_at: hoursAgo(300), metrics: { age_hours: 170 } }, NOW), false);
});

test('collectAll fills performance memory from the publish log and joins ledger details', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-i-'));
  const store = new Store(dir);
  store.appendPublishLog({ slot_key: '2026-12-28-S4', slot_id: 'S4', status: 'PUBLISHED', ig_media_id: 'm9', published_at: hoursAgo(30), format: 'countdown-trap', is_experiment: true, experiment_id: 'Methods-2026-Q1-trap-AI-1' });
  store.addLedgerItem({ slot_key: '2026-12-28-S4', format: 'countdown-trap', design_elements: ['countdown', 'big-number'], durationSec: 20 });
  const seeds = path.join(dir, 'f.json'); fs.writeFileSync(seeds, JSON.stringify({ formats: [{ id: 'countdown-trap', template: 'x', origin: 'seed', status: 'trial' }] }));
  const registry = new Registry({ seedsPath: seeds, statePath: path.join(dir, 'r.json') });
  const collector = new InsightsCollector({ publisher: fakePub({ reach: 500, views: 600, ig_reels_avg_watch_time: 8000 }) });
  const r = await collectAll({ store, collector, registry, cfg, now: NOW });
  assert.equal(r.measured, 1);
  const v = store.performance().videos[0];
  assert.equal(v.format, 'countdown-trap'); assert.deepEqual(v.design_elements, ['countdown', 'big-number']);
  assert.equal(v.metrics.age_hours, 30); assert.equal(v.duration_sec, 20);
  const again = await collectAll({ store, collector, registry, cfg, now: NOW });
  assert.equal(again.measured, 0, 'not re-measured until 72h');
});

test('a total failure is not saved as zeros, and old fake zeros are read again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-i-'));
  const store = new Store(dir);
  for (const id of ['a1', 'a2', 'a3']) store.appendPublishLog({ slot_key: `2026-12-28-${id}`, slot_id: 'S4', status: 'PUBLISHED', ig_media_id: id, published_at: hoursAgo(30), format: 'countdown-trap' });
  const seeds = path.join(dir, 'f.json'); fs.writeFileSync(seeds, JSON.stringify({ formats: [{ id: 'countdown-trap', template: 'x', origin: 'seed', status: 'trial' }] }));
  const registry = new Registry({ seedsPath: seeds, statePath: path.join(dir, 'r.json') });
  const allNames = Object.values(new InsightsCollector({ publisher: {} }).metrics);
  const broken = new InsightsCollector({ publisher: fakePub({}, allNames) });
  const r = await collectAll({ store, collector: broken, registry, cfg, now: NOW });
  assert.equal(r.measured, 0); assert.equal(r.failures, 2, 'stops after two failed reads');
  assert.ok(store.performance().videos.every(v => !v.metrics), 'no fake zeros recorded');
  assert.ok(r.notes.some(n => /no numbers at all/.test(n)));
  // an earlier run saved fake zeros: they are treated as unmeasured and read again
  const perf = store.performance(); perf.videos[0].metrics = { reach: 0, plays: 0, shares: 0, saves: 0, likes: 0, comments: 0, follows: 0, avg_watch_sec: 0, age_hours: 30 }; store.savePerformance(perf);
  const good = new InsightsCollector({ publisher: fakePub({ reach: 400, views: 500 }) });
  const r2 = await collectAll({ store, collector: good, registry, cfg, now: NOW });
  assert.ok(r2.measured >= 1);
  assert.ok(store.performance().videos.some(v => v.metrics?.reach === 400));
});
