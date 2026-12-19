import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]);
  return JSON.parse(stdout);
}

/** Mean loudness in dB of the audio track (very negative = silent). */
export async function meanVolume(file) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-']).catch(e => e);
  const m = /mean_volume:\s*(-?[\d.]+|-inf) dB/.exec(stderr || '');
  if (!m) return -Infinity;
  return m[1] === '-inf' ? -Infinity : parseFloat(m[1]);
}

/**
 * Hard spec check before a Reel is allowed into the publish buffer:
 * 1080x1920, 30fps, H.264 yuv420p, AAC audio present and audible, duration inside the slot range.
 */
export async function checkVideoSpec(file, { durationSec, brand, minMeanVolumeDb = -45 }) {
  const info = await probe(file);
  const v = info.streams.find(s => s.codec_type === 'video');
  const a = info.streams.find(s => s.codec_type === 'audio');
  const problems = [];
  const spec = brand.video;
  if (!v) problems.push('no video stream');
  else {
    if (v.width !== spec.width || v.height !== spec.height) problems.push(`size ${v.width}x${v.height}`);
    const [n, d] = v.r_frame_rate.split('/').map(Number);
    if (Math.round(n / d) !== spec.fps) problems.push(`fps ${n}/${d}`);
    if (v.codec_name !== 'h264') problems.push(`video codec ${v.codec_name}`);
    if (v.pix_fmt !== spec.pixFmt) problems.push(`pix_fmt ${v.pix_fmt}`);
  }
  if (!a) problems.push('no audio stream');
  else if (a.codec_name !== 'aac') problems.push(`audio codec ${a.codec_name}`);
  const dur = parseFloat(info.format.duration);
  if (dur < durationSec[0] - 0.25 || dur > durationSec[1] + 0.25) problems.push(`duration ${dur.toFixed(2)}s outside ${durationSec[0]}-${durationSec[1]}s`);
  let vol = null;
  if (a) {
    vol = await meanVolume(file);
    if (vol < minMeanVolumeDb) problems.push(`audio too quiet (${vol} dB)`);
  }
  return { ok: problems.length === 0, problems, durationSec: dur, meanVolumeDb: vol };
}

/** Speech check on the isolated voice track: is something actually being said? */
export async function voiceIsAudible(voiceFile, minMeanVolumeDb = -40) {
  return (await meanVolume(voiceFile)) > minMeanVolumeDb;
}

/**
 * Measures a finished video for the render checker (src/agent/checks.js: checkRender).
 * Uses ffmpeg's own detectors: black frames, frozen picture, silence, peak loudness, and how many distinct moments the picture has.
 */
export async function inspectRender(file, { speechFile = null } = {}) {
  const info = await probe(file);
  const durationSec = parseFloat(info.format.duration);
  const ff = async args => (await run('ffmpeg', ['-hide_banner', '-nostats', ...args]).catch(e => e)).stderr || '';
  const sum = (text, re) => { let t = 0, m; while ((m = re.exec(text))) t += parseFloat(m[1]); return t; };
  const longest = (text, re) => { let t = 0, m; while ((m = re.exec(text))) t = Math.max(t, parseFloat(m[1])); return t; };
  const black = await ff(['-i', file, '-vf', 'blackdetect=d=0.2:pic_th=0.98', '-an', '-f', 'null', '-']);
  const frozen = await ff(['-i', file, '-vf', 'freezedetect=n=-60dB:d=0.8', '-an', '-f', 'null', '-']);
  const quiet = await ff(['-i', file, '-vn', '-af', 'silencedetect=n=-45dB:d=1.0', '-f', 'null', '-']);
  const vol = await ff(['-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-']);
  const mean = /mean_volume:\s*(-?[\d.]+|-inf) dB/.exec(vol), max = /max_volume:\s*(-?[\d.]+|-inf) dB/.exec(vol);
  const num = m => (m && m[1] !== '-inf' ? parseFloat(m[1]) : null);
  // Distinct moments: sample 8 frames, hash their raw bytes, count different ones.
  const hashes = new Set();
  for (let i = 1; i <= 8; i++) {
    const t = (durationSec * i) / 9;
    const { stdout } = await run('ffmpeg', ['-v', 'error', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=48:86', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { encoding: 'buffer', maxBuffer: 1 << 20 }).catch(() => ({ stdout: Buffer.alloc(0) }));
    let h = 0; const b = stdout; for (let k = 0; k < b.length; k += 7) h = (h * 31 + (b[k] >> 3)) | 0; hashes.add(h);
  }
  let speechSec = null;
  if (speechFile) { const sp = await probe(speechFile); speechSec = parseFloat(sp.format.duration); }
  return { durationSec, meanVolumeDb: num(mean), maxVolumeDb: num(max), blackSec: sum(black, /black_duration:([\d.]+)/g), frozenSec: longest(frozen, /freeze_duration:\s*([\d.]+)/g),
    silentLongestSec: longest(quiet, /silence_duration:\s*([\d.]+)/g), distinctFrames: hashes.size, speechSec };
}
