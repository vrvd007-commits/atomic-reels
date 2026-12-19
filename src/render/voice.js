import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export async function audioDuration(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  return parseFloat(stdout.trim());
}

function cacheKey(parts) {
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
}

/** Errors that mean "credits are gone or the key is bad": fall back and tell the operator. */
function isCreditProblem(status, body) {
  return status === 401 || status === 402 || /quota|credit|exceeded/i.test(body || '');
}

/** ElevenLabs gives a start and end time for every character; fold that into one entry per word. */
export function wordsFromAlignment(al) {
  const ch = al?.characters || [], st = al?.character_start_times_seconds || [], en = al?.character_end_times_seconds || [];
  const words = []; let cur = null;
  ch.forEach((c, i) => {
    if (/\s/.test(c)) { if (cur) { words.push(cur); cur = null; } return; }
    if (!cur) cur = { w: '', t0: st[i], t1: en[i] };
    cur.w += c; cur.t1 = en[i];
  });
  if (cur) words.push(cur);
  return words;
}

async function elevenlabs({ script, cfg, apiKey, fetchImpl, outFile }) {
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${cfg.voiceId}/with-timestamps?output_format=${cfg.outputFormat}`;
  const body = JSON.stringify({ text: script, model_id: cfg.model, voice_settings: cfg.voiceSettings });
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'xi-api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' }, body });
    if ([404, 405, 422].includes(res.status)) { // timestamps not available for this voice or model: plain audio, captions are then timed by length
      const plain = await fetchImpl(url.replace('/with-timestamps', ''), { method: 'POST', headers: { 'xi-api-key': apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' }, body });
      if (plain.ok) { fs.writeFileSync(outFile, Buffer.from(await plain.arrayBuffer())); return null; }
    }
    if (res.ok) {
      const j = await res.json();
      fs.writeFileSync(outFile, Buffer.from(j.audio_base64, 'base64'));
      return wordsFromAlignment(j.alignment || j.normalized_alignment);
    }
    const text = await res.text().catch(() => '');
    lastErr = Object.assign(new Error(`ElevenLabs ${res.status}: ${text.slice(0, 200)}`), { status: res.status, creditProblem: isCreditProblem(res.status, text) });
    if (lastErr.creditProblem || res.status < 500 && res.status !== 429) break; // retry only 429 and 5xx
    await new Promise(r => setTimeout(r, 1500));
  }
  throw lastErr;
}

async function have(cmd) {
  try { await run(process.platform === 'win32' ? 'where' : 'which', [cmd]); return true; } catch { return false; }
}

/** Local fallback voices so something is always spoken. Returns the engine name used, or null. */
export async function localTts({ script, cfg, outFile, env = process.env }) {
  const wav = outFile.replace(/\.\w+$/, '') + '.fallback.wav';
  if (process.platform === 'darwin' && await have('say')) {
    const aiff = wav.replace(/\.wav$/, '.aiff');
    try {
      await run('say', ['-v', cfg.fallback.macVoice, '-o', aiff, script]);
      await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', aiff, '-ar', '44100', '-ac', '1', outFile]);
      return `macos-say:${cfg.fallback.macVoice}`;
    } catch { /* fall through to the next engine */ }
  }
  const piperModel = env[cfg.fallback.piperModelEnv];
  if (piperModel && await have('piper')) {
    try {
      await new Promise((resolve, reject) => {
        const p = execFile('piper', ['-m', piperModel, '-f', wav], err => (err ? reject(err) : resolve()));
        p.stdin.end(script);
      });
      await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-ar', '44100', '-ac', '1', outFile]);
      return 'piper';
    } catch { /* fall through */ }
  }
  if (await have('espeak-ng')) {
    try {
      await run('espeak-ng', ['-v', cfg.fallback.espeakVoice, '-s', '160', '-w', wav, script]);
      await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-ar', '44100', '-ac', '1', outFile]);
      return 'espeak-ng';
    } catch { /* fall through */ }
  }
  return null;
}

/**
 * Make the voice for one script. Order: cache -> ElevenLabs -> local TTS -> none.
 * Never throws for an engine problem: it reports `engine: 'none'` so the caller can still render
 * (music + burned-in captions) and raise an alert. Results are cached by script+voice+model.
 */
export async function synthesize({ script, cfg, cacheDir, env = process.env, fetchImpl = globalThis.fetch, skipElevenLabs = false }) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const ttsCfg = cfg.elevenlabs;
  const key = cacheKey({ v: 2, script, voice: ttsCfg.voiceId, model: ttsCfg.model, s: ttsCfg.voiceSettings });
  const wordsFile = path.join(cacheDir, `${key}.words.json`);
  const cached = path.join(cacheDir, `${key}.mp3`);
  const notes = [];

  if (fs.existsSync(cached)) {
    return { path: cached, engine: 'elevenlabs', cached: true, durationSec: await audioDuration(cached), words: fs.existsSync(wordsFile) ? JSON.parse(fs.readFileSync(wordsFile, 'utf8')) : null, notes };
  }
  if (script.length > ttsCfg.maxScriptChars) notes.push(`script is ${script.length} chars (budget ${ttsCfg.maxScriptChars})`);

  if (!skipElevenLabs && env.ELEVENLABS_API_KEY && ttsCfg.voiceId) {
    try {
      const words = await elevenlabs({ script, cfg: ttsCfg, apiKey: env.ELEVENLABS_API_KEY, fetchImpl, outFile: cached });
      fs.writeFileSync(wordsFile, JSON.stringify(words));
      return { path: cached, engine: 'elevenlabs', cached: false, durationSec: await audioDuration(cached), words, notes };
    } catch (e) {
      notes.push(`elevenlabs failed: ${e.message}`);
      if (e.creditProblem) notes.push('CREDIT_OR_KEY_PROBLEM');
    }
  } else if (!env.ELEVENLABS_API_KEY) {
    notes.push('no ELEVENLABS_API_KEY');
  } else if (!ttsCfg.voiceId) {
    notes.push('no voiceId configured');
  }

  const fb = path.join(cacheDir, `${key}.fallback.mp3`);
  const engine = await localTts({ script, cfg, outFile: fb, env });
  if (engine) {
    notes.push('USED_FALLBACK_VOICE');
    return { path: fb, engine, cached: false, durationSec: await audioDuration(fb), notes };
  }
  notes.push('NO_VOICE_AVAILABLE');
  return { path: null, engine: 'none', cached: false, durationSec: 0, notes };
}
