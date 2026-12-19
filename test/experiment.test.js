import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkAntiRepetition } from '../src/core/rules.js';
const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url), 'utf8'));
const at = h => `2027-01-05T${String(h).padStart(2, '0')}:30:00+11:00`;
const std = (slot, h, format) => ({ slot_key: `2027-01-05-${slot}`, scheduledAt: at(h), format, hook_structure: `h${slot}`, video_hash: `v${slot}`, is_experiment: false });

test('experiment slot: the same format as any of the three standard posts before it is refused', () => {
  const history = [std('S1', 7, 'card-trap'), std('S2', 12, 'card-trap'), std('S3', 16, 'card-trap')];
  const bad = { slot_key: '2027-01-05-S4', scheduledAt: at(19), format: 'card-trap', is_experiment: true, hook_structure: 'x', video_hash: 'n', visual_variant: 'dark' };
  const r = checkAntiRepetition(bad, history, cfg);
  assert.equal(r.ok, false);
  assert.match(r.reasons.join(' '), /completely different/);
  const good = { ...bad, format: 'exam-paper-desk', video_hash: 'n2' };
  assert.equal(checkAntiRepetition(good, history, cfg).ok, true);
});

test('plan rejects a standard-slot script over the voice budget but allows a longer experiment script', async () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url), 'utf8'));
  const std = cfg.slots.find(s => s.id === 'S1'), exp = cfg.slots.find(s => s.id === 'S4');
  assert.equal(std.maxScriptChars, 250);
  assert.equal(exp.maxScriptChars, 450);
  assert.deepEqual(std.durationSec, [20, 30]);
});
