import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/core/state.js';
import { Registry } from '../src/learn/registry.js';
import { healthReport } from '../src/agent/health.js';
import { buildAnalysis, buildWeekly } from '../src/agent/digest.js';
import { daySchedule } from '../src/core/time.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const mk = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h-')); return { store: new Store(dir), registry: new Registry({ seedsPath: new URL('../config/formats.json', import.meta.url).pathname, statePath: path.join(dir, 'r.json') }) }; };
const NOW = new Date('2026-12-20T03:00:00Z'); // 14:00 Melbourne
const codes = r => r.findings.map(f => f.code);

test('health: an empty system is flagged as having no runway and no heartbeat', () => {
  const { store } = mk(); const r = healthReport({ store, cfg, now: NOW });
  assert.equal(r.level, 'urgent'); assert.ok(codes(r).includes('RUNWAY_LOW')); assert.ok(codes(r).includes('NO_HEARTBEAT'));
});

test('health: a healthy system reports ok', () => {
  const { store } = mk();
  store.writeJson('heartbeat.json', { neo: { at: NOW.toISOString() }, github: { at: NOW.toISOString() } });
  let n = 0; for (const d of ['2026-12-21', '2026-12-22', '2026-12-23']) for (const s of daySchedule(d, cfg)) store.addLedgerItem({ slot_key: s.key, scheduledAt: s.scheduledAt.toISOString(), status: 'rendered', format: 'f' + n++ });
  for (const s of daySchedule('2026-12-20', cfg).slice(0, 2)) { store.upsertSlot(s.key, { key: s.key, status: 'PUBLISHED', scheduledAt: s.scheduledAt.toISOString() }); }
  const r = healthReport({ store, cfg, now: NOW });
  assert.equal(r.level, 'ok', JSON.stringify(r.findings)); assert.equal(r.postedLast48h, 2);
});

test('health: failed, overdue, stale runner and fallback voice are each caught', () => {
  const { store } = mk();
  store.writeJson('heartbeat.json', { neo: { at: '2026-12-20T00:00:00Z' }, github: { at: NOW.toISOString() } });
  const [s1, s2] = daySchedule('2026-12-20', cfg);
  store.upsertSlot(s1.key, { key: s1.key, status: 'LEASED', scheduledAt: s1.scheduledAt.toISOString() });
  store.upsertSlot(s2.key, { key: s2.key, status: 'FAILED', error: 'token expired', scheduledAt: s2.scheduledAt.toISOString() });
  for (let i = 0; i < 4; i++) store.addLedgerItem({ slot_key: 'x' + i, scheduledAt: '2026-12-21T00:00:00Z', status: 'rendered', voice_engine: 'piper', renderedAt: NOW.toISOString() });
  const r = healthReport({ store, cfg, now: NOW });
  for (const c of ['SLOT_FAILED', 'SLOT_OVERDUE', 'RUNNER_STALE', 'VOICE_FALLBACK']) assert.ok(codes(r).includes(c), c + ' missing: ' + codes(r));
});

const rec = (id, fmt, score, extra = {}) => ({ video_id: id, slot_key: id, slot_id: 'S1', format: fmt, hook: 'h' + id, hook_structure: 'q', design_elements: ['a'], published_at: '2026-12-18T00:00:00Z', duration_sec: 16,
  metrics: { reach: 1000 * (1 + score), plays: 2000, shares: 5, saves: 5, follows: 1, avg_watch_sec: 8, age_hours: 72 }, ...extra });
test('analysis and weekly: buckets, experiment verdicts and an honest caution on small samples', () => {
  const { store, registry } = mk();
  const p = store.performance(); p.videos = [rec('a', 'whiteboard-solve', 0), rec('b', 'whiteboard-solve', 0), rec('c', 'whiteboard-solve', 0), rec('d', 'countdown-trap', 1.5, { is_experiment: true, experiment_id: 'E1', hypothesis: 'H' })]; store.savePerformance(p);
  const a = buildAnalysis({ store, registry, cfg, now: NOW });
  assert.equal(a.measured, 4); assert.match(a.caution, /hunch/); assert.equal(a.experiments[0].experiment_id, 'E1');
  assert.ok(a.by_format.find(x => x.key === 'countdown-trap')); assert.ok(a.by_duration.length >= 1);
  const w = buildWeekly({ store, registry, cfg, now: NOW });
  assert.ok(w.totals.reach > 0); assert.equal(w.posted, 0);
});
