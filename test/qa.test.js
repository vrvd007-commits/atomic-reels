import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { qaTemplate } from '../src/render/qa.js';

const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));
const data = { hook: 'Spot the trap', cta: { headline: 'First week free', sub: 'Small classes. Max 10 students.' } };
const run = name => qaTemplate({ template: `_fixtures/${name}`, data, durationSec: 8, brand });
const codes = r => r.problems.map(p => p.code);

test('QA accepts a minimal well-formed template (so generated formats CAN pass)', async () => {
  const r = await run('good-minimal');
  assert.deepEqual(r.problems, [], JSON.stringify(r.problems));
  assert.equal(r.ok, true);
});

const cases = [
  ['bad-offscreen', 'TEXT_OUTSIDE_SIDE_MARGIN'],
  ['bad-static', 'STATIC'],
  ['bad-nondeterministic', 'NON_DETERMINISTIC'],
  ['bad-overlap', 'TEXT_OVERLAP'],
  ['bad-nocta', 'MISSING_CTA'],
  ['bad-network', 'NETWORK_REQUEST'],
  ['bad-smallfont', 'TEXT_TOO_SMALL'],
  ['bad-font', 'OFF_BRAND_FONT'],
  ['bad-markup', 'RAW_MARKUP'],
  ['bad-blank', 'BLANK_FRAME'],
  ['bad-throws', 'INIT_FAILED']
];
for (const [name, code] of cases) {
  test(`QA rejects ${name} with ${code}`, async () => {
    const r = await run(name);
    assert.equal(r.ok, false);
    assert.ok(codes(r).includes(code), `expected ${code}, got ${codes(r).join(',')}`);
  });
}

test('the shipped whiteboard-solve format passes the same gate', async () => {
  const { sampleItem } = await import('../src/samples.js');
  const captions = [{ t0: 0.5, t1: 3, text: 'Differentiate x squared' }, { t0: 3, t1: 6, text: 'times e to the three x.' }];
  const d = { variant: 'navy', hook: sampleItem.hook, problemLatex: sampleItem.problemLatex, subjectTag: sampleItem.subjectTag, steps: sampleItem.steps, captions, cta: sampleItem.cta };
  const r = await qaTemplate({ template: 'whiteboard-solve', data: d, durationSec: 16, brand });
  assert.deepEqual(r.problems, []);
});
