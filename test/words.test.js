import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWordTrack, spokenText } from '../src/render/captions.js';
import { wordsFromAlignment } from '../src/render/voice.js';

test('words: ElevenLabs character timings fold into one entry per word', () => {
  const text = 'Hi there.';
  const chars = [...text];
  const st = chars.map((_, i) => i * 0.1), en = chars.map((_, i) => i * 0.1 + 0.1);
  const w = wordsFromAlignment({ characters: chars, character_start_times_seconds: st, character_end_times_seconds: en });
  assert.deepEqual(w.map(x => x.w), ['Hi', 'there.']);
  assert.ok(Math.abs(w[1].t0 - 0.3) < 1e-9);
  assert.ok(Math.abs(w[1].t1 - 0.9) < 1e-9);
});

test('words: *key* marks are removed from speech and kept as key words; voice timings are shifted by the lead-in', () => {
  assert.equal(spokenText('Plot the *data* now'), 'Plot the data now');
  const t = buildWordTrack('Plot the *data* now', { words: [{ t0: 0, t1: 0.3 }, { t0: 0.3, t1: 0.5 }, { t0: 0.5, t1: 1 }, { t0: 1, t1: 1.4 }], startSec: 0.5, durationSec: 2 });
  assert.deepEqual(t.map(x => x.w), ['Plot', 'the', 'data', 'now']);
  assert.deepEqual(t.map(x => x.key), [false, false, true, false]);
  assert.equal(t[2].t0, 1.0);
});

test('words: without voice timings the words are spread over the speech, in order', () => {
  const t = buildWordTrack('one two three', { startSec: 1, durationSec: 3 });
  assert.equal(t[0].t0, 1);
  assert.ok(t[1].t0 > t[0].t0 && t[2].t0 > t[1].t0);
  assert.ok(Math.abs(t[2].t1 - 4) < 0.01);
});
