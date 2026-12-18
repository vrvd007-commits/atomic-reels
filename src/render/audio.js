import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MUSIC_EXT = /\.(mp3|m4a|wav|aac|flac)$/i;

/** Pick a licensed track from assets/music deterministically per seed, or null if none are present. */
export function pickMusic(musicDir, seed = '') {
  if (!fs.existsSync(musicDir)) return null;
  const files = fs.readdirSync(musicDir).filter(f => MUSIC_EXT.test(f)).sort();
  if (!files.length) return null;
  const h = parseInt(crypto.createHash('sha1').update(seed).digest('hex').slice(0, 8), 16);
  return path.join(musicDir, files[h % files.length]);
}

/** Placeholder bed used only until licensed music is added to assets/music. Not for production posting. */
export async function placeholderMusic(outFile, durationSec) {
  const d = Math.ceil(durationSec) + 2;
  const tone = (f, v) => `sine=frequency=${f}:duration=${d}:sample_rate=44100,volume=${v}`;
  await run('ffmpeg', ['-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', tone(220, 0.30), '-f', 'lavfi', '-i', tone(277.18, 0.22), '-f', 'lavfi', '-i', tone(329.63, 0.22),
    '-filter_complex', '[0][1][2]amix=inputs=3:normalize=0,lowpass=f=900,tremolo=f=0.4:d=0.3',
    outFile]);
  return outFile;
}

/**
 * Mix voice (optional) over music to an AAC-ready file of exactly `durationSec`.
 * Music sits low and ducks under the voice; the result is loudness-normalised.
 */
export async function mixAudio({ voicePath, musicPath, durationSec, outFile, mix }) {
  const d = durationSec.toFixed(3);
  const fadeOutStart = Math.max(0, durationSec - 1.2).toFixed(3);
  const delayMs = Math.round(mix.voiceLeadSec * 1000);
  const args = ['-y', '-loglevel', 'error', '-stream_loop', '-1', '-i', musicPath];
  let filter;
  if (voicePath) {
    args.push('-i', voicePath);
    filter =
      `[0:a]volume=${mix.musicVolume},afade=t=in:d=0.6,afade=t=out:st=${fadeOutStart}:d=1.2[m];` +
      `[1:a]adelay=${delayMs}|${delayMs},aresample=44100,asplit=2[vsc][v];` +
      `[m][vsc]sidechaincompress=threshold=0.04:ratio=8:attack=20:release=300[md];` +
      `[md][v]amix=inputs=2:duration=longest:normalize=0,loudnorm=I=${mix.targetLufs}:TP=-1.5:LRA=11,atrim=0:${d},apad=whole_dur=${d}[a]`;
  } else {
    filter =
      `[0:a]volume=${Math.min(0.5, mix.musicVolume * 2.5)},afade=t=in:d=0.6,afade=t=out:st=${fadeOutStart}:d=1.2,` +
      `loudnorm=I=${mix.targetLufs}:TP=-1.5:LRA=11,atrim=0:${d}[a]`;
  }
  args.push('-filter_complex', filter, '-map', '[a]', '-t', d, '-ar', '44100', '-ac', '2', outFile);
  await run('ffmpeg', args);
  return outFile;
}
