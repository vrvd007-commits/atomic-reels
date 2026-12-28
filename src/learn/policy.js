// Which format does a slot use? Mostly what has worked (exploit), sometimes what is unproven (explore).
import { aggregate } from './score.js';

const TRIALS_NEEDED = 3;
export const is3d = f => !!f?.designElements?.includes('3d');

/** The 3D scene that has gone longest without being used, so the experiment slot rotates through them. */
export function next3d(registry, history = []) {
  const lastUsed = id => Math.max(0, ...history.filter(h => h.format === id).map(h => +new Date(h.scheduledAt)));
  return registry.byStatus('trial', 'active').filter(is3d).sort((a, b) => lastUsed(a.id) - lastUsed(b.id) || a.id.localeCompare(b.id))[0]?.id || null;
}

/**
 * role 'experiment' (slot 4): run any trial format that has not had its tries yet, otherwise ask the agent to invent a new one.
 * role 'standard': usually an ACTIVE format weighted by evidence (score + exploration bonus); `epsilon` of the time a trial format.
 */
export function chooseNext({ registry, records, role, rng = Math.random, now = new Date(), epsilon = 0.15, temperature = 0.35, lastFormat = null }) {
  const agg = aggregate(records, { now });
  const stat = id => agg.get(`format:${id}`) || { n: 0, shrunk: 0 };
  const totalN = [...agg.entries()].filter(([k]) => k.startsWith('format:')).reduce((a, [, v]) => a + v.n, 0);
  const owed = registry.byStatus('trial').filter(f => !is3d(f) && stat(f.id).n < TRIALS_NEEDED).sort((a, b) => stat(a.id).n - stat(b.id).n || a.id.localeCompare(b.id));

  if (role === 'experiment') {
    if (owed.length) return { action: 'trial', format: owed[0].id, reason: `trial ${stat(owed[0].id).n + 1} of ${TRIALS_NEEDED}` };
    return { action: 'invent', format: null, reason: 'no format is waiting for trials: invent a new one' };
  }
  if (owed.length && rng() < epsilon) return { action: 'trial', format: owed[0].id, reason: 'exploration' };

  const active = registry.byStatus('active').filter(f => f.id !== lastFormat && !is3d(f));
  const pool = active.length ? active : registry.byStatus('active').filter(f => !is3d(f));
  if (!pool.length) return { action: 'invent', format: null, reason: 'no active format' };
  const bonus = id => 0.3 * Math.sqrt(Math.log(totalN + 2) / (stat(id).n + 1));
  const weights = pool.map(f => Math.exp((stat(f.id).shrunk + bonus(f.id)) / temperature));
  const sum = weights.reduce((a, b) => a + b, 0);
  let x = rng() * sum;
  for (let i = 0; i < pool.length; i++) { x -= weights[i]; if (x <= 0) return { action: 'use', format: pool[i].id, reason: 'weighted by results' }; }
  return { action: 'use', format: pool.at(-1).id, reason: 'weighted by results' };
}
