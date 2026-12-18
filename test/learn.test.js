import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { relScore, baselines, aggregate, isMeasured } from '../src/learn/score.js';
import { Registry } from '../src/learn/registry.js';
import { evaluateFormats, submitCandidate, learningReport } from '../src/learn/lifecycle.js';
import { chooseNext } from '../src/learn/policy.js';
import { qaTemplate } from '../src/render/qa.js';

const NOW = new Date('2026-12-30T00:00:00Z');
const cfg = { winsToPromote: 3, baselineWindowDays: 7 };
const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));
const day = n => new Date(NOW.getTime() - n * 86400000).toISOString();

let seq = 0;
function rec({ format = 'whiteboard-solve', slot = 'S1', daysAgo = 2, reach = 1000, watch = 6, shares = 10, saves = 10, follows = 3, elements = [], hook = 'question', age = 48, dur = 15 } = {}) {
  seq++;
  return { video_id: `v${seq}`, format, slot_id: slot, published_at: day(daysAgo), duration_sec: dur, design_elements: elements, hook_structure: hook,
    metrics: { reach, avg_watch_sec: watch, shares, saves, follows, age_hours: age } };
}
const typical = (n = 10, slot = 'S1') => Array.from({ length: n }, () => rec({ format: 'baseline-fmt', slot }));

function tmpRegistry() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-l-'));
  const seeds = path.join(d, 'formats.json');
  fs.writeFileSync(seeds, JSON.stringify({ formats: [
    { id: 'whiteboard-solve', label: 'WB', template: 'whiteboard-solve', origin: 'seed', status: 'active' },
    { id: 'baseline-fmt', label: 'Base', template: 'whiteboard-solve', origin: 'seed', status: 'active' }
  ] }));
  return new Registry({ seedsPath: seeds, statePath: path.join(d, 'reg.json') });
}
const gen = (reg, id) => reg.register({ id, label: id, template: `generated/${id}`, designElements: ['x'] });

test('score: better than baseline is positive, worse is negative, typical is about zero', () => {
  const base = baselines(typical(), { now: NOW });
  assert.ok(Math.abs(relScore(rec({ format: 'a' }), base)) < 0.05);
  assert.ok(relScore(rec({ reach: 3000, watch: 11, shares: 60, saves: 60, follows: 20 }), base) > 0.5);
  assert.ok(relScore(rec({ reach: 200, watch: 2, shares: 0, saves: 0, follows: 0 }), base) < -0.5);
});

test('unsettled numbers (under 24h old) are ignored, so a fresh post cannot mislead the learning', () => {
  assert.equal(isMeasured(rec({ age: 5 })), false);
  const records = [...typical(), rec({ format: 'new-fmt', reach: 9000, age: 3 })];
  assert.equal(aggregate(records, { now: NOW }).get('format:new-fmt'), undefined);
});

test('shrinkage: one lucky video does not outrank a format that is steadily good', () => {
  const lucky = rec({ format: 'lucky', reach: 8000, watch: 14, shares: 200, saves: 200, follows: 60 });
  const steady = Array.from({ length: 8 }, () => rec({ format: 'steady', reach: 1600, watch: 8, shares: 25, saves: 25, follows: 6 }));
  const agg = aggregate([...typical(), lucky, ...steady], { now: NOW });
  assert.ok(agg.get('format:lucky').mean > agg.get('format:steady').mean, 'raw mean favours the fluke');
  assert.ok(agg.get('format:steady').shrunk > agg.get('format:lucky').shrunk * 0.5, 'shrunk score tempers it');
  assert.ok(agg.get('format:lucky').shrunk < agg.get('format:lucky').mean);
});

test('design elements are scored across formats, so a trick that works anywhere is learned', () => {
  const recs = [...typical(), ...Array.from({ length: 4 }, (_, i) => rec({ format: `f${i}`, elements: ['zoom-punch'], reach: 2500, watch: 10, shares: 40, saves: 40, follows: 8 }))];
  const agg = aggregate(recs, { now: NOW });
  assert.equal(agg.get('element:zoom-punch').n, 4);
  assert.ok(agg.get('element:zoom-punch').shrunk > 0.2);
});

test('registry: generated formats start as candidates and cannot use bad ids or paths', () => {
  const reg = tmpRegistry();
  const f = gen(reg, 'graph-morph');
  assert.equal(f.status, 'candidate');
  assert.equal(reg.get('whiteboard-solve').status, 'active');
  assert.throws(() => reg.register({ id: 'Bad Id', label: 'x', template: 'generated/x' }));
  assert.throws(() => reg.register({ id: 'ok-id', label: 'x', template: '../../etc/passwd' }));
  assert.throws(() => gen(reg, 'graph-morph'), /already exists/);
  reg.setStatus('graph-morph', 'trial', 'qa');
  assert.equal(reg.get('graph-morph').history.at(-1).to, 'trial');
});

test('lifecycle: three wins promote a trial format to active', () => {
  const reg = tmpRegistry(); gen(reg, 'new-one'); reg.setStatus('new-one', 'trial');
  const wins = Array.from({ length: 3 }, () => rec({ format: 'new-one', slot: 'S4', reach: 2500, watch: 10, shares: 40, saves: 40, follows: 8 }));
  const records = [...typical(10, 'S4'), ...wins];
  const ch = evaluateFormats({ registry: reg, records, cfg, now: NOW });
  assert.deepEqual(ch.map(c => [c.id, c.status]), [['new-one', 'active']]);
});

test('lifecycle: a trial format that keeps losing is retired, a promising one is left alone', () => {
  const reg = tmpRegistry(); gen(reg, 'dud'); gen(reg, 'maybe'); reg.setStatus('dud', 'trial'); reg.setStatus('maybe', 'trial');
  const dud = Array.from({ length: 4 }, () => rec({ format: 'dud', slot: 'S4', reach: 300, watch: 2, shares: 0, saves: 0, follows: 0 }));
  const maybe = [rec({ format: 'maybe', slot: 'S4', reach: 2500, watch: 10, shares: 40, saves: 40, follows: 8 })];
  const ch = evaluateFormats({ registry: reg, records: [...typical(10, 'S4'), ...dud, ...maybe], cfg, now: NOW });
  assert.deepEqual(ch.map(c => [c.id, c.status]), [['dud', 'retired']]);
  assert.equal(reg.get('maybe').status, 'trial');
});

test('lifecycle: an active format is not retired if that would leave fewer than two', () => {
  const reg = tmpRegistry();
  const bad = Array.from({ length: 9 }, () => rec({ format: 'whiteboard-solve', reach: 100, watch: 1, shares: 0, saves: 0, follows: 0 }));
  const ch = evaluateFormats({ registry: reg, records: [...typical(), ...bad], cfg, now: NOW });
  assert.equal(ch.length, 0);
});

test('policy: the experiment slot runs owed trials first, then asks Claude to invent something new', () => {
  const reg = tmpRegistry(); gen(reg, 'try-me'); reg.setStatus('try-me', 'trial');
  assert.deepEqual(chooseNext({ registry: reg, records: [], role: 'experiment' }).action, 'trial');
  const done = Array.from({ length: 3 }, () => rec({ format: 'try-me', slot: 'S4' }));
  assert.equal(chooseNext({ registry: reg, records: [...typical(10, 'S4'), ...done], role: 'experiment' }).action, 'invent');
});

test('policy: standard slots favour what has worked and never repeat the previous format', () => {
  const reg = tmpRegistry();
  const good = Array.from({ length: 6 }, () => rec({ format: 'whiteboard-solve', reach: 2500, watch: 10, shares: 40, saves: 40, follows: 8 }));
  const records = [...typical(), ...good];
  let wb = 0, base = 0;
  let i = 0; const rng = () => ((i++ * 0.6180339887) % 1);
  for (let k = 0; k < 200; k++) { const c = chooseNext({ registry: reg, records, role: 'standard', rng, now: NOW }); if (c.format === 'whiteboard-solve') wb++; else base++; }
  assert.ok(wb > base * 1.5, `${wb} vs ${base}`);
  for (let k = 0; k < 20; k++) assert.notEqual(chooseNext({ registry: reg, records, role: 'standard', rng, now: NOW, lastFormat: 'whiteboard-solve' }).format, 'whiteboard-solve');
});

test('policy: some standard slots explore a trial format', () => {
  const reg = tmpRegistry(); gen(reg, 'explore-me'); reg.setStatus('explore-me', 'trial');
  const c = chooseNext({ registry: reg, records: [], role: 'standard', rng: () => 0.01 });
  assert.equal(c.format, 'explore-me');
});

test('learning report lists every format with its evidence', () => {
  const reg = tmpRegistry();
  const rep = learningReport({ registry: reg, records: [...typical(), rec({ format: 'whiteboard-solve' })], now: NOW });
  assert.equal(rep.formats.length, 2);
  assert.ok(rep.measuredVideos >= 11);
});

test('submitCandidate: a failing template stays a candidate and reports why', async () => {
  const reg = tmpRegistry(); gen(reg, 'broken-one');
  const dir = path.join(process.cwd(), 'src/render/templates/generated');
  fs.mkdirSync(dir, { recursive: true });
  const sample = path.join(dir, 'broken-one.sample.json');
  fs.writeFileSync(sample, JSON.stringify({ data: {}, durations: [8] }));
  try {
    const r = await submitCandidate({ registry: reg, id: 'broken-one', brand, qaFn: async () => ({ ok: false, problems: [{ code: 'STATIC', msg: 'x' }], stats: {} }) });
    assert.equal(r.ok, false);
    assert.equal(reg.get('broken-one').status, 'candidate');
    assert.equal(reg.get('broken-one').qa.problems[0].code, 'STATIC');
  } finally { fs.rmSync(sample, { force: true }); }
});

test('submitCandidate: missing sample file is rejected', async () => {
  const reg = tmpRegistry(); gen(reg, 'no-sample');
  const r = await submitCandidate({ registry: reg, id: 'no-sample', brand });
  assert.equal(r.ok, false);
  assert.equal(r.problems[0].code, 'NO_SAMPLE');
});

test('end to end: a real invented template passes the real gate and becomes a trial format', async () => {
  const reg = tmpRegistry(); gen(reg, 'e2e-good');
  const dir = path.join(process.cwd(), 'src/render/templates/generated');
  fs.mkdirSync(dir, { recursive: true });
  const html = path.join(dir, 'e2e-good.html'), sample = path.join(dir, 'e2e-good.sample.json');
  fs.copyFileSync(path.join(process.cwd(), 'src/render/templates/_fixtures/good-minimal.html'), html);
  fs.writeFileSync(sample, JSON.stringify({ data: { hook: 'Spot the trap', cta: { headline: 'First week free', sub: 'Small classes.' } }, durations: [8, 20] }));
  try {
    const r = await submitCandidate({ registry: reg, id: 'e2e-good', brand, qaFn: qaTemplate });
    assert.equal(r.ok, true, JSON.stringify(r.problems));
    assert.equal(reg.get('e2e-good').status, 'trial');
  } finally { fs.rmSync(html, { force: true }); fs.rmSync(sample, { force: true }); }
});
