import { waivedReasons } from '../core/waive.js';
import { healthReport } from './health.js';
import { captionBrief } from './captions.js';
import { buildAnalysis } from './digest.js';
import { DAY_MS } from './util.js';

/** How often each agent should report in (hours) before the Chief calls it late. */
export const AGENTS = {
  'insights-analyst': { everyH: 26, label: 'Insights analyst' },
  'content': { everyH: 26, label: 'Content agent' },
  'script-checker': { everyH: 26, label: 'Script checker' },
  'design': { everyH: 26, label: 'Design agent' },
  'design-checker': { everyH: 26, label: 'Design checker' },
  'captions': { everyH: 26, label: 'Captions + hashtags' },
  'format-studio': { everyH: 26, label: 'Format Studio' },
  'watchdog': { everyH: 4, label: 'Watchdog' },
  'doctor': { everyH: 3, label: 'Doctor' },
  'research': { everyH: 26, label: 'Research agent' },
  'weekly-report': { everyH: 8 * 24, label: 'Weekly report' }
};
const KEY = n => `_agent:${n}`; // underscore keys are ignored by the runner-health check

/** Every Claude agent calls this when it finishes. */
export function logAgentRun(store, name, status, summary, now = new Date()) {
  if (!AGENTS[name] && name !== 'chief') throw new Error(`unknown agent "${name}"`);
  const hb = store.readJson('heartbeat.json', {});
  hb[KEY(name)] = { at: now.toISOString(), status: status === 'problem' ? 'problem' : 'ok', summary: String(summary || '').slice(0, 400) };
  store.writeJson('heartbeat.json', hb);
}

export function agentStatus(store, now = new Date()) {
  const hb = store.readJson('heartbeat.json', {});
  return Object.entries(AGENTS).map(([name, a]) => {
    const r = hb[KEY(name)];
    const ageH = r ? (now - new Date(r.at)) / 3600000 : null;
    const state = !r ? 'never_ran' : r.status === 'problem' ? 'problem' : ageH > a.everyH ? 'late' : 'ok';
    return { agent: name, label: a.label, state, last_run: r?.at || null, hours_ago: ageH === null ? null : +ageH.toFixed(1), last_summary: r?.summary || null };
  });
}

/** Everything the Chief of Content needs to oversee the whole operation in one read. */
export function chiefBrief({ store, registry, brand, cfg, offer = {}, now = new Date() }) {
  const health = healthReport({ store, cfg, now });
  const agents = agentStatus(store, now);
  const ledger = store.ledger().items;
  const next24 = ledger.filter(i => new Date(i.scheduledAt) > now && new Date(i.scheduledAt) - now < DAY_MS)
    .map(i => ({ slot_key: i.slot_key, format: i.format, hook: i.hook, caption_final: !!i.caption_final, is_experiment: !!i.is_experiment, rendered: !!i.videoUrl || i.status === 'rendered' }));
  const cb = captionBrief({ store, brand, cfg, offer, now, limit: 50 });
  const slots = Object.values(store.slots());
  const last24 = slots.filter(s => now - new Date(s.scheduledAt) < DAY_MS && new Date(s.scheduledAt) <= now)
    .map(s => ({ slot: s.key, status: s.status, error: s.error || null }));
  const blocked = ledger.filter(i => i.status !== 'published' && new Date(i.scheduledAt) > now && waivedReasons(i).length).map(i => ({ slot_key: i.slot_key, reasons: waivedReasons(i), note: 'will post anyway' }));
  const issues = [];
  for (const a of agents) if (a.state !== 'ok') issues.push({ owner: a.agent, code: `AGENT_${a.state.toUpperCase()}`, detail: a.state === 'never_ran' ? 'has never reported in' : a.state === 'late' ? `last ran ${a.hours_ago}h ago` : a.last_summary });
  for (const f of health.findings || []) if (f.level !== 'ok') issues.push({ owner: 'watchdog', code: f.code, detail: f.message, fix: f.fix });
  const undone = next24.filter(i => !i.caption_final);
  if (undone.length) issues.push({ owner: 'captions', code: 'CAPTIONS_PENDING', detail: `${undone.length} Reel(s) in the next 24h still use the draft caption` });
  const undesigned = next24.filter(i => !i.format);
  if (undesigned.length) issues.push({ owner: 'design', code: 'DESIGN_PENDING', detail: `${undesigned.length} Reel(s) in the next 24h have a script but no design yet (the code fallback will dress them if the Design agent does not)` });
  const warned = ledger.filter(i => i.render_warnings?.length && now - new Date(i.renderedAt || 0) < DAY_MS);
  if (warned.length) issues.push({ owner: 'watchdog', code: 'RENDER_WARNINGS', detail: `${warned.length} Reel(s) rendered with warnings: ${warned.slice(0, 3).map(i => `${i.slot_key} (${i.render_warnings.join('; ')})`).join(' | ')}` });
  const stages = ledger.filter(i => new Date(i.scheduledAt) > now).reduce((a, i) => { a[i.status] = (a[i.status] || 0) + 1; return a; }, {});
  const unreviewed = ledger.filter(i => new Date(i.scheduledAt) > now && i.status !== 'published' && !i.reviews?.script).length;
  if (unreviewed) issues.push({ owner: 'script-checker', code: 'UNREVIEWED', detail: `${unreviewed} upcoming Reel(s) have not had a script review` });
  if (blocked.length) issues.push({ owner: 'content', code: 'CHECKS_WAIVED', detail: `${blocked.length} planned Reel(s) will post despite a failed check (nothing is held)` });
  const status = issues.some(i => /URGENT|FAILED|MISSED|DOWN|OVERDUE|RUNWAY_LOW/.test(i.code) || health.level === 'urgent') ? 'red' : issues.length ? 'amber' : 'green';
  return { generated_at: now.toISOString(), pipeline_stages: stages, suggested_status: status, health_level: health.level, agents, issues, next_24h: next24, last_24h: last24, blocked,
    learning: (({ measured, caution, top, bottom, experiments, by_format }) => ({ measured, caution, top, bottom, experiments, by_format: by_format.slice(0, 5) }))(buildAnalysis({ store, registry, cfg, now })), delegation: 'You oversee only and have NO veto: nothing you report can stop a slot from posting. To get something improved, fire the owning agent (fire_trigger) or alert; never edit scripts yourself.' };
}

const VALID = ['green', 'amber', 'red'];
/** Saves the Chief's report where the Chief of Staff reads it. Validates shape; keeps the last 30. */
export function saveChiefReport(store, report, now = new Date()) {
  const problems = [];
  if (!VALID.includes(report.status)) problems.push('status must be green, amber or red');
  if (!report.headline || report.headline.length > 160) problems.push('headline required, max 160 characters');
  for (const k of ['posted', 'coming_up', 'learning']) if (!report[k]) problems.push(`missing ${k}`);
  for (const k of ['needs_from_chief_of_staff', 'actions_taken']) if (!Array.isArray(report[k])) problems.push(`${k} must be a list (can be empty)`);
  if (problems.length) return { ok: false, problems };
  const hb = store.readJson('heartbeat.json', {});
  const history = [...(hb._chief_reports?.items || []), { at: now.toISOString(), ...report }].slice(-30);
  hb._chief_reports = { at: now.toISOString(), items: history };
  store.writeJson('heartbeat.json', hb);
  return { ok: true, notify: report.status !== 'green' || report.needs_from_chief_of_staff.length > 0 };
}

export function readChiefReports(store, n = 1) {
  const items = store.readJson('heartbeat.json', {})._chief_reports?.items || [];
  return items.slice(-n);
}
