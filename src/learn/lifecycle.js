// candidate -> (QA gate) -> trial -> (3 wins vs the 7-day median) -> active -> retired when it stops working.
import fs from 'node:fs';
import path from 'node:path';
import { qaTemplate } from '../render/qa.js';
import { ROOT } from '../render/engine.js';
import { aggregate, relScore, baselines, isMeasured, WIN_THRESHOLD } from './score.js';

/**
 * Runs the automated gate on a candidate at the short end and the long end of the experiment range.
 * The template ships with a sample: src/render/templates/generated/<id>.sample.json = { data, durations? }.
 */
export async function submitCandidate({ registry, id, brand, qaFn = qaTemplate, rootDir = ROOT }) {
  const f = registry.get(id);
  if (!f) throw new Error(`Unknown format ${id}`);
  const samplePath = path.join(rootDir, 'src/render/templates', `${f.template}.sample.json`);
  if (!fs.existsSync(samplePath)) return fail(registry, id, [{ code: 'NO_SAMPLE', msg: `missing ${f.template}.sample.json` }]);
  const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
  const durations = sample.durations || [15, 30, 45];
  const problems = []; const stats = [];
  for (const d of durations) {
    const r = await qaFn({ template: f.template, data: sample.data, durationSec: d, brand });
    stats.push({ durationSec: d, ...r.stats });
    for (const p of r.problems) problems.push({ ...p, durationSec: d });
  }
  if (problems.length) return fail(registry, id, problems, stats);
  registry.setQa(id, { ok: true, at: new Date().toISOString(), stats });
  registry.setStatus(id, 'trial', 'passed automated QA');
  return { ok: true, status: 'trial', stats };
}
function fail(registry, id, problems, stats = []) {
  registry.setQa(id, { ok: false, at: new Date().toISOString(), problems: problems.slice(0, 12), stats });
  return { ok: false, status: 'candidate', problems };
}

/** Per-format trial results, scored against the baseline. */
function resultsFor(records, id, now, cfg) {
  const base = baselines(records, { windowDays: cfg.baselineWindowDays, now });
  return records.filter(r => r.format === id && isMeasured(r)).map(r => relScore(r, base));
}

/**
 * Decide status changes from evidence. Pure function of the records; returns the changes it made.
 *  trial  -> active   after `winsToPromote` wins
 *  trial  -> retired  after 4 tries with fewer than 2 wins, or 3 tries with a clearly bad average
 *  active -> retired  when the last 8 uses average clearly below the account median (never below 2 active formats)
 */
export function evaluateFormats({ registry, records, cfg, now = new Date() }) {
  const changes = [];
  for (const f of registry.list()) {
    const res = resultsFor(records, f.id, now, cfg);
    const wins = res.filter(s => s >= WIN_THRESHOLD).length;
    const mean = res.length ? res.reduce((a, b) => a + b, 0) / res.length : 0;
    if (f.status === 'trial') {
      if (wins >= cfg.winsToPromote) changes.push(apply(registry, f.id, 'active', `${wins} wins in ${res.length} runs (mean ${mean.toFixed(2)})`));
      else if ((res.length >= 4 && wins < 2) || (res.length >= 3 && mean < -0.25)) changes.push(apply(registry, f.id, 'retired', `${wins} wins in ${res.length} runs (mean ${mean.toFixed(2)})`));
    } else if (f.status === 'active' && f.origin !== 'seed-protected') {
      const recent = res.slice(-8);
      const rmean = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
      const activeCount = registry.byStatus('active').length;
      if (recent.length >= 8 && rmean < -0.2 && activeCount > 2) changes.push(apply(registry, f.id, 'retired', `last 8 uses averaged ${rmean.toFixed(2)}`));
    }
  }
  return changes;
}
function apply(registry, id, status, reason) { registry.setStatus(id, status, reason); return { id, status, reason }; }

/** What the daily Content agent reads before it decides what to make: ranked formats, elements and hooks. */
export function learningReport({ registry, records, now = new Date() }) {
  const agg = aggregate(records, { now });
  const rows = [...agg.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.shrunk - a.shrunk);
  const by = p => rows.filter(r => r.key.startsWith(p));
  return {
    measuredVideos: records.filter(r => isMeasured(r)).length,
    formats: registry.list().map(f => ({ id: f.id, status: f.status, origin: f.origin, ...(agg.get(`format:${f.id}`) || { n: 0, mean: 0, shrunk: 0, wins: 0 }) })),
    elements: by('element:'), hooks: by('hook:'), tags: by('tag:')
  };
}
