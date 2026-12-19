import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildCaptionTrack, planDuration } from '../src/render/captions.js';
import { synthesize, localTts } from '../src/render/voice.js';
import { mixAudio, placeholderMusic } from '../src/render/audio.js';
import { meanVolume, probe } from '../src/render/check.js';

const voiceCfg = JSON.parse(fs.readFileSync(new URL('../config/voice.json', import.meta.url)));
const cfg = { ...voiceCfg, elevenlabs: { ...voiceCfg.elevenlabs, voiceId: 'test-voice' } };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reels-r-'));

function makeTone(file, sec = 2) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${sec}`, '-ar', '44100', file]);
  return fs.readFileSync(file);
}

test('captions: no chunk exceeds the line limit and no lone trailing word', () => {
  const t = buildCaptionTrack('Differentiate x squared times e to the three x. Use the product rule, and watch the chain rule on the exponential.', { startSec: 0.5, durationSec: 9 });
  for (const c of t) assert.ok(c.text.length <= 26, c.text);
  assert.ok(t.every(c => c.text.split(' ').length > 1 || c.text.length > 3), 'no one-letter chunk');
  assert.equal(t[0].t0, 0.5);
  assert.ok(Math.abs(t.at(-1).t1 - 9.5) < 0.01, 'chunks fill the voice duration');
  for (let i = 1; i < t.length; i++) assert.ok(Math.abs(t[i].t0 - t[i - 1].t1) < 0.01, 'contiguous');
});

test('planDuration clamps to the slot range', () => {
  assert.equal(planDuration({ voiceSec: 2, leadSec: 0.5, tailSec: 3, range: [12, 20] }), 12);
  assert.equal(planDuration({ voiceSec: 30, leadSec: 0.5, tailSec: 3, range: [12, 20] }), 20);
  assert.equal(planDuration({ voiceSec: 9.4, leadSec: 0.5, tailSec: 3, range: [12, 20] }), 13);
});

test('ElevenLabs success is used and then served from cache', async () => {
  const dir = tmp();
  const bytes = makeTone(path.join(dir, 'src.mp3'));
  let calls = 0;
  const text = 'hello there', chars = [...text];
  const alignment = { characters: chars, character_start_times_seconds: chars.map((_, i) => i * 0.05), character_end_times_seconds: chars.map((_, i) => i * 0.05 + 0.05) };
  const fetchImpl = async () => { calls++; return { ok: true, status: 200, json: async () => ({ audio_base64: Buffer.from(bytes).toString('base64'), alignment }), text: async () => '' }; };
  const env = { ELEVENLABS_API_KEY: 'k' };
  const a = await synthesize({ script: 'hello there', cfg, cacheDir: dir, env, fetchImpl });
  assert.equal(a.engine, 'elevenlabs');
  assert.equal(a.cached, false);
  assert.deepEqual(a.words.map(w => w.w), ['hello', 'there'], 'word timings come back with the audio');
  const b = await synthesize({ script: 'hello there', cfg, cacheDir: dir, env, fetchImpl });
  assert.equal(b.cached, true);
  assert.deepEqual(b.words.map(w => w.w), ['hello', 'there'], 'and are cached with it');
  assert.equal(calls, 1, 'a retry or re-render must not spend credits twice');
});

test('out of credits (402): falls back, flags the credit problem, still reports honestly', async () => {
  const fetchImpl = async () => ({ ok: false, status: 402, text: async () => 'quota_exceeded', arrayBuffer: async () => new ArrayBuffer(0) });
  const r = await synthesize({ script: 'no credits left', cfg, cacheDir: tmp(), env: { ELEVENLABS_API_KEY: 'k' }, fetchImpl });
  assert.ok(r.notes.includes('CREDIT_OR_KEY_PROBLEM'));
  assert.equal(r.engine, 'none', 'no local engine in the test env, so it must say so rather than pretend');
  assert.ok(r.notes.includes('NO_VOICE_AVAILABLE'));
});

test('server errors are retried once, then fall back', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: false, status: 503, text: async () => 'busy', arrayBuffer: async () => new ArrayBuffer(0) }; };
  const r = await synthesize({ script: 'server trouble', cfg, cacheDir: tmp(), env: { ELEVENLABS_API_KEY: 'k' }, fetchImpl });
  assert.equal(calls, 2);
  assert.equal(r.engine, 'none');
});

test('no key and no voice id is reported, not crashed', async () => {
  const r = await synthesize({ script: 'x', cfg, cacheDir: tmp(), env: {} });
  assert.ok(r.notes.includes('no ELEVENLABS_API_KEY'));
});

test('local TTS returns null when no engine is configured', async () => {
  assert.equal(await localTts({ script: 'x', cfg, outFile: path.join(tmp(), 'o.mp3'), env: {} }), null);
});

test('mixAudio makes exactly the requested length and audible output, with and without a voice', async () => {
  const dir = tmp();
  const music = await placeholderMusic(path.join(dir, 'm.wav'), 10);
  const voice = path.join(dir, 'v.mp3');
  makeTone(voice, 3);
  for (const v of [voice, null]) {
    const out = path.join(dir, `mix-${v ? 'voice' : 'novoice'}.m4a`);
    await mixAudio({ voicePath: v, musicPath: music, durationSec: 8, outFile: out, mix: voiceCfg.mix });
    const d = parseFloat((await probe(out)).format.duration);
    assert.ok(Math.abs(d - 8) < 0.15, `duration ${d}`);
    assert.ok((await meanVolume(out)) > -40);
  }
});

test('silent audio is detected', async () => {
  const f = path.join(tmp(), 'silent.wav');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '2', f]);
  assert.ok((await meanVolume(f)) < -60);
});
