/**
 * Split the spoken script into short burned-in caption chunks, timed in proportion to character count
 * across the voice. Most viewers watch muted, so every Reel carries these whether or not a voice exists.
 * Chunks break at punctuation or when a line would pass `maxChars`, so no chunk wraps or leaves a lone word.
 */
export function buildCaptionTrack(script, { startSec, durationSec, maxChars = 24 }) {
  const words = script.trim().split(/\s+/).filter(Boolean);
  const chunks = [];
  let cur = [];
  for (const w of words) {
    if (cur.length && [...cur, w].join(' ').length > maxChars) { chunks.push(cur.join(' ')); cur = []; }
    cur.push(w);
    if (/[.,?!:;]$/.test(w)) { chunks.push(cur.join(' ')); cur = []; }
  }
  if (cur.length) chunks.push(cur.join(' '));

  const total = chunks.reduce((n, c) => n + c.length, 0) || 1;
  let t = startSec;
  return chunks.map(text => {
    const len = (text.length / total) * durationSec;
    const item = { t0: +t.toFixed(3), t1: +(t + len).toFixed(3), text };
    t += len;
    return item;
  });
}

/** Clamp the Reel length to the slot's allowed range, from voice length plus lead-in and end card. */
export function planDuration({ voiceSec, leadSec, tailSec, range }) {
  const wanted = voiceSec + leadSec + tailSec;
  return Math.min(range[1], Math.max(range[0], Math.ceil(wanted * 2) / 2));
}


/** The script as spoken: *word* markers (which mark orange key words on screen) are removed. */
export const spokenText = script => String(script).replace(/\*/g, '');

/**
 * One entry per spoken word: { w, key, t0, t1 } on the Reel's own clock (seconds).
 * `words` are the voice engine's own timings (relative to the start of the speech) when it gave them; otherwise
 * the words are spread over the speech in proportion to their length. `*word*` in the script marks a key word.
 */
export function buildWordTrack(script, { words, startSec, durationSec }) {
  const toks = String(script).trim().split(/\s+/).filter(Boolean);
  const out = toks.map(tok => ({ w: tok.replace(/\*/g, ''), key: tok.includes('*') }));
  if (Array.isArray(words) && words.length === toks.length) {
    words.forEach((x, i) => { out[i].t0 = +(startSec + x.t0).toFixed(3); out[i].t1 = +(startSec + x.t1).toFixed(3); });
  } else {
    const total = out.reduce((n, x) => n + x.w.length + 1, 0) || 1;
    let t = startSec;
    for (const x of out) { const len = ((x.w.length + 1) / total) * durationSec; x.t0 = +t.toFixed(3); x.t1 = +(t + len).toFixed(3); t += len; }
  }
  return out;
}
