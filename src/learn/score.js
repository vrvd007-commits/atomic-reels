// Turns raw Instagram numbers into one comparable score, and aggregates it per format / design element / hook.
// Everything is RELATIVE to the account's own recent median for the same slot, so a quiet account and a busy
// one are judged fairly, and time-of-day effects do not get blamed on the format.

export const WEIGHTS = { retention: 0.35, reach: 0.25, saveShare: 0.25, follow: 0.15 };
const EPS = { retention: 0.02, reach: 1, saveShare: 0.002, follow: 0.0005 };

export function features(m, durationSec) {
  const reach = Math.max(m.reach ?? m.plays ?? 0, 1);
  const dur = Math.max(durationSec || m.duration_sec || 1, 1);
  return {
    retention: Math.min((m.avg_watch_sec ?? 0) / dur, 1.5),
    reach,
    saveShare: ((m.shares || 0) + (m.saves || 0)) / reach,
    follow: (m.follows || 0) / reach
  };
}

const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

/** A record counts once Instagram's numbers have settled. */
export const isMeasured = (r, minAgeHours = 24) => r && r.metrics && (r.metrics.age_hours ?? 0) >= minAgeHours;

/** Per-slot medians over the trailing window, falling back to all slots when a slot has under 3 videos. */
export function baselines(records, { windowDays = 7, now = new Date(), minAgeHours = 24 } = {}) {
  const cutoff = now.getTime() - windowDays * 86400000;
  const recent = records.filter(r => isMeasured(r, minAgeHours) && new Date(r.published_at || r.date).getTime() >= cutoff);
  const mk = rows => {
    const f = rows.map(r => features(r.metrics, r.duration_sec));
    return Object.fromEntries(Object.keys(WEIGHTS).map(k => [k, median(f.map(x => x[k]))]));
  };
  const out = { all: mk(recent), n: recent.length };
  for (const slot of new Set(recent.map(r => r.slot_id))) {
    const rows = recent.filter(r => r.slot_id === slot);
    out[slot] = rows.length >= 3 ? mk(rows) : out.all;
  }
  return out;
}

/** ln-lift against the baseline, weighted. 0 = typical, +0.3 is roughly 35% better, -0.3 roughly 26% worse. */
export function relScore(rec, base) {
  const b = base[rec.slot_id] || base.all;
  const f = features(rec.metrics, rec.duration_sec);
  let s = 0;
  for (const [k, w] of Object.entries(WEIGHTS)) s += w * Math.log((f[k] + EPS[k]) / ((b[k] || 0) + EPS[k]));
  return s;
}

export const WIN_THRESHOLD = 0.10; // a "win" beats the baseline by roughly 10% or more

/** keys a record contributes to */
export function keysFor(rec) {
  return [`format:${rec.format}`, ...(rec.design_elements || []).map(e => `element:${e}`), ...(rec.hook_structure ? [`hook:${rec.hook_structure}`] : []), ...(rec.hashtags || []).map(t => `tag:${t}`)];
}

/**
 * Mean score per key with shrinkage toward 0 (k pseudo-observations), so one lucky video cannot crown a format.
 * Returns Map key -> { n, mean, shrunk, wins }.
 */
export function aggregate(records, { now = new Date(), windowDays = 7, minAgeHours = 24, k = 3, historyDays = 60 } = {}) {
  const base = baselines(records, { windowDays, now, minAgeHours });
  const horizon = now.getTime() - historyDays * 86400000;
  const acc = new Map();
  for (const r of records) {
    if (!isMeasured(r, minAgeHours)) continue;
    if (new Date(r.published_at || r.date).getTime() < horizon) continue;
    const s = relScore(r, base);
    for (const key of keysFor(r)) {
      const a = acc.get(key) || { n: 0, sum: 0, wins: 0 };
      a.n++; a.sum += s; if (s >= WIN_THRESHOLD) a.wins++;
      acc.set(key, a);
    }
  }
  const out = new Map();
  for (const [key, a] of acc) out.set(key, { n: a.n, mean: a.sum / a.n, shrunk: a.sum / (a.n + k), wins: a.wins });
  return out;
}
