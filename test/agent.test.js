import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/core/state.js';
import { Registry } from '../src/learn/registry.js';
import { buildBrief } from '../src/agent/brief.js';
import { ingestPlan } from '../src/agent/plan.js';
import { runMathChecks } from '../src/agent/mathcheck.js';
import { sampleItem } from '../src/samples.js';
import { daySchedule } from '../src/core/time.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));
const mk = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-'));
  return { store: new Store(dir), registry: new Registry({ seedsPath: new URL('../config/formats.json', import.meta.url).pathname, statePath: path.join(dir, 'reg.json') }) }; };
const NOW = new Date('2026-12-19T20:00:00Z'); // 07:00 on the 20th, Melbourne
const slotKey = id => daySchedule('2026-12-20', cfg).find(s => s.slotId === id).key;
const good = (id, extra = {}) => ({ ...sampleItem, slot_key: slotKey(id), mathChecks: [{ kind: 'derivative', expr: 'x**2*exp(3*x)', result: 'x*exp(3*x)*(2+3*x)' }], ...extra });

test('mathcheck: correct maths passes, wrong maths and junk fail', async () => {
  assert.equal((await runMathChecks([{ kind: 'derivative', expr: 'x^2 e^(3x)', result: 'x e^(3x) (2+3x)' }, { kind: 'solve', eq: 'x^2-5x+6', solutions: ['2', '3'] }, { kind: 'integral', expr: '2x e^(x^2)', result: 'e^(x^2)' }, { kind: 'equal', a: 'sin(x)^2+cos(x)^2', b: '1' }])).ok, true);
  assert.equal((await runMathChecks([{ kind: 'derivative', expr: 'x**2*exp(3*x)', result: 'x*exp(3*x)*(2+x)' }])).ok, false);
  assert.equal((await runMathChecks([{ kind: 'solve', eq: 'x**2-5*x+6', solutions: ['2', '4'] }])).ok, false);
  assert.equal((await runMathChecks([{ kind: 'nonsense' }])).ok, false);
  assert.equal((await runMathChecks([{ kind: 'value', expr: '1' }])).ok, false);
});

test('plan: a good item is accepted and the agent cannot self-certify maths', async () => {
  const { store, registry } = mk();
  const r = await ingestPlan({ store, registry, cfg, brand, now: NOW, plan: [good('S1', { mathsVerified: true })] });
  assert.deepEqual(r.accepted, [slotKey('S1')]);
  assert.equal(store.ledger().items[0].mathsVerified, true);
  const bad = await ingestPlan({ store, registry, cfg, brand, now: NOW, plan: [good('S2', { hook: 'Another hook entirely', hook_structure: 'x', mathChecks: [{ kind: 'derivative', expr: 'x**2', result: '3*x' }] })] });
  assert.match(bad.rejected[0].problems.join(), /maths check failed/);
  const none = await ingestPlan({ store, registry, cfg, brand, now: NOW, plan: [good('S2', { mathChecks: undefined, mathsVerified: true })] });
  assert.match(none.rejected[0].problems.join(), /no mathChecks/);
});

test('plan: unknown or retired formats, past slots, bad slot keys and overwrites are all refused', async () => {
  const { store, registry } = mk();
  const run = it => ingestPlan({ store, registry, cfg, brand, now: NOW, plan: [it] }).then(r => r.rejected[0]?.problems.join() || 'ACCEPTED');
  assert.match(await run(good('S1', { format: 'does-not-exist' })), /does not exist/);
  assert.match(await run({ ...good('S1'), slot_key: '2026-12-19-S1' }), /already passed/);
  assert.match(await run({ ...good('S1'), slot_key: 'nonsense' }), /unknown slot/);
  assert.equal(await run(good('S1')), 'ACCEPTED');
  store.updateLedgerItem(slotKey('S1'), { status: 'rendered' });
  assert.match(await run(good('S1', { hook: 'A different hook now' })), /will not overwrite/);
});

test('plan: experiment slot needs experiment fields; one bad item does not block the rest', async () => {
  const { store, registry } = mk();
  const r = await ingestPlan({ store, registry, cfg, brand, now: NOW, plan: [good('S4'), good('S1', { hook: 'Fresh hook for S1', hook_structure: 'q' })] });
  assert.deepEqual(r.accepted, [slotKey('S1')]);
  assert.match(r.rejected[0].problems.join(), /is_experiment/);
});

test('brief: lists the slots that still need content with a suggestion, and hides ones already planned', async () => {
  const { store, registry } = mk();
  await ingestPlan({ store, registry, cfg, brand, now: NOW, plan: [good('S1')] });
  const b = buildBrief({ store, registry, cfg, offer: {}, now: NOW, horizonDays: 1, rng: () => 0.5 });
  assert.ok(!b.needs.some(n => n.slot_key === slotKey('S1')));
  // Two days are in the horizon; count what the schedule really holds (a one-off slot such as S5 on 2026-12-21 adds to that day only).
  const expectedNeeds = ['2026-12-20', '2026-12-21'].reduce((n, d) => n + daySchedule(d, cfg).length, 0) - 1; // minus S1, already planned
  assert.equal(b.needs.length, expectedNeeds);
  const s4 = b.needs.find(n => n.slot_key === slotKey('S4'));
  assert.equal(s4.role, 'experiment'); assert.equal(s4.suggestion.action, 'trial'); assert.equal(s4.suggestion.format, 'countdown-trap');
  assert.equal(b.upcoming.length, 1);
});
