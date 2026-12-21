// Command line for the scheduled Claude agents.
//   node src/agent.js brief                -> prints the JSON brief (after pulling the latest shared state)
//   node src/agent.js plan <plan.json>     -> validates the plan, writes accepted items to the ledger, pushes shared state, prints the verdict
//   node src/agent.js note "<text>"        -> appends a lesson to performance memory notes
import './core/proxy.js';
import fs from 'node:fs';
import path from 'node:path';
import { buildFromEnv } from './runner.js';
import { buildBrief } from './agent/brief.js';
import { ingestPlan } from './agent/plan.js';
import { designBrief, applyDesigns, autoDesignDue } from './agent/design.js';
import { checkScript, checkDesign } from './agent/checks.js';
import { reviewBrief, applyReviews } from './agent/review.js';
import { captionBrief, applyCaptions } from './agent/captions.js';
import { chiefBrief, logAgentRun, saveChiefReport, readChiefReports } from './agent/chief.js';
import { healthReport } from './agent/health.js';
import { diagnose, formatMessage } from './agent/doctor.js';
import { saveResearch } from './agent/research.js';
import { buildAnalysis, buildWeekly } from './agent/digest.js';
import { ROOT } from './render/engine.js';

const [, , cmd, arg] = process.argv;
const ctx = await buildFromEnv();
const offer = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/offer.json'), 'utf8'));
if (ctx.sync) await ctx.sync.pull();
if (cmd === 'brief') {
  console.log(JSON.stringify(buildBrief({ store: ctx.store, registry: ctx.registry, cfg: ctx.cfg, offer }), null, 1));
} else if (cmd === 'plan') {
  const plan = JSON.parse(fs.readFileSync(arg, 'utf8'));
  const r = await ingestPlan({ store: ctx.store, registry: ctx.registry, cfg: ctx.cfg, brand: ctx.brand, plan, scriptsOnly: process.argv[4] !== '--legacy' });
  if (ctx.sync) await ctx.sync.push();
  console.log(JSON.stringify(r, null, 1));
  process.exitCode = r.rejected.length ? 2 : 0;
} else if (cmd === 'design-brief') {
  console.log(JSON.stringify(designBrief({ store: ctx.store, registry: ctx.registry, cfg: ctx.cfg, brand: ctx.brand }), null, 1));
} else if (cmd === 'design-apply') {
  const r = applyDesigns({ store: ctx.store, registry: ctx.registry, cfg: ctx.cfg, brand: ctx.brand, designs: JSON.parse(fs.readFileSync(arg, 'utf8')) });
  if (ctx.sync) await ctx.sync.push();
  console.log(JSON.stringify(r, null, 1)); process.exitCode = r.rejected.length ? 2 : 0;
} else if (cmd === 'design-fallback') {
  const r = autoDesignDue({ store: ctx.store, registry: ctx.registry, cfg: ctx.cfg, brand: ctx.brand });
  if (ctx.sync) await ctx.sync.push();
  console.log(JSON.stringify(r, null, 1));
} else if (cmd === 'review-brief') {
  console.log(JSON.stringify(reviewBrief({ store: ctx.store, stage: arg, cfg: ctx.cfg }), null, 1));
} else if (cmd === 'review-apply') {
  const r = applyReviews({ store: ctx.store, stage: arg, verdicts: JSON.parse(fs.readFileSync(process.argv[4], 'utf8')) });
  if (ctx.sync) await ctx.sync.push();
  console.log(JSON.stringify(r, null, 1)); process.exitCode = r.rejected.length ? 2 : 0;
} else if (cmd === 'check') {
  // Re-runs the script and design checkers over everything still waiting. Used by the checking agents and the Chief.
  const out = [];
  for (const i of ctx.store.ledger().items) {
    if (['published', 'blocked'].includes(i.status) || new Date(i.scheduledAt) <= new Date()) continue;
    const slotCfg = ctx.cfg.slots.find(s => i.slot_key.endsWith(s.id));
    const s = checkScript(i, slotCfg, ctx.brand);
    const d = i.status === 'scripted' ? null : checkDesign(i, { slotCfg, registry: ctx.registry, brand: ctx.brand, history: ctx.store.ledger().items.filter(x => x.slot_key !== i.slot_key && x.status !== 'blocked' && x.status !== 'scripted') });
    out.push({ slot_key: i.slot_key, status: i.status, script: { ok: s.ok, problems: s.problems, warnings: s.warnings }, design: d && { ok: d.ok, problems: d.problems, warnings: d.warnings }, render_warnings: i.render_warnings || [] });
  }
  console.log(JSON.stringify(out, null, 1)); process.exitCode = out.some(x => !x.script.ok || (x.design && !x.design.ok)) ? 2 : 0;
} else if (cmd === 'reset-renders') {
  // Forget every finished render that has not been posted, so the next tick makes them again (new voice, new look).
  // Pause the background job first so it does not render while this runs.
  const reset = [];
  for (const i of ctx.store.ledger().items) {
    const st = ctx.store.getSlot(i.slot_key)?.status;
    if (['PUBLISHED', 'LEASED', 'CONTAINER_CREATED'].includes(st) || i.status === 'published' || !i.videoUrl) continue;
    ctx.store.updateLedgerItem(i.slot_key, { status: 'planned', videoUrl: null, video_hash: null, durationSec: null, voice_engine: null, renderedAt: null });
    reset.push(i.slot_key);
  }
  if (ctx.sync) await ctx.sync.push();
  console.log(JSON.stringify({ reset }, null, 1));
} else if (cmd === 'captions-brief') {
  console.log(JSON.stringify(captionBrief({ store: ctx.store, brand: ctx.brand, cfg: ctx.cfg, offer }), null, 1));
} else if (cmd === 'captions-apply') {
  const r = applyCaptions({ store: ctx.store, brand: ctx.brand, cfg: ctx.cfg, updates: JSON.parse(fs.readFileSync(arg, 'utf8')) });
  if (ctx.sync) await ctx.sync.push();
  console.log(JSON.stringify(r, null, 1)); process.exitCode = r.rejected.length ? 2 : 0;
} else if (cmd === 'agent-log') {
  logAgentRun(ctx.store, arg, process.argv[4] === 'problem' ? 'problem' : 'ok', process.argv[5] || process.argv[4] || '');
  if (ctx.sync) await ctx.sync.push();
} else if (cmd === 'chief-brief') {
  console.log(JSON.stringify(chiefBrief({ store: ctx.store, registry: ctx.registry, brand: ctx.brand, cfg: ctx.cfg, offer }), null, 1));
} else if (cmd === 'chief-report') {
  const r = saveChiefReport(ctx.store, JSON.parse(fs.readFileSync(arg, 'utf8')));
  if (r.ok) { logAgentRun(ctx.store, 'chief', 'ok', JSON.parse(fs.readFileSync(arg, 'utf8')).headline); if (ctx.sync) await ctx.sync.push(); }
  if (r.ok && r.notify) { const rep = JSON.parse(fs.readFileSync(arg, 'utf8')); await ctx.notify([{ level: rep.status === 'red' ? 'urgent' : 'warn', text: `Chief of Content: ${rep.headline}` }]); }
  console.log(JSON.stringify(r, null, 1)); process.exitCode = r.ok ? 0 : 2;
} else if (cmd === 'chief-read') {
  console.log(JSON.stringify(readChiefReports(ctx.store, Number(arg) || 1), null, 1));
} else if (cmd === 'health') {
  const r = healthReport({ store: ctx.store, cfg: ctx.cfg });
  console.log(JSON.stringify(r, null, 1)); process.exitCode = r.level === 'urgent' ? 2 : 0;
} else if (cmd === 'doctor') {
  // node src/agent.js doctor [--notify]: what is wrong, why, and the fix. --notify sends one phone message per problem.
  const r = diagnose({ store: ctx.store, cfg: ctx.cfg });
  if (process.argv.includes('--notify')) {
    await ctx.notify(r.diagnoses.map(d => ({ level: d.canWait ? 'warn' : 'urgent', text: formatMessage(d) })));
    logAgentRun(ctx.store, 'doctor', r.healthy ? 'ok' : 'problem', r.healthy ? 'all clear' : r.diagnoses.map(d => d.code).join(', '));
    if (ctx.sync) await ctx.sync.push();
  }
  console.log(JSON.stringify(r, null, 1)); process.exitCode = r.diagnoses.some(d => !d.canWait) ? 2 : 0;
} else if (cmd === 'research-save') {
  const r = saveResearch(ctx.store, JSON.parse(fs.readFileSync(arg, 'utf8')));
  if (r.ok) { logAgentRun(ctx.store, 'research', 'ok', `${r.saved} ideas`); if (ctx.sync) await ctx.sync.push(); }
  console.log(JSON.stringify(r, null, 1)); process.exitCode = r.ok ? 0 : 2;
} else if (cmd === 'analysis') {
  console.log(JSON.stringify(buildAnalysis({ store: ctx.store, registry: ctx.registry, cfg: ctx.cfg }), null, 1));
} else if (cmd === 'weekly') {
  console.log(JSON.stringify(buildWeekly({ store: ctx.store, registry: ctx.registry, cfg: ctx.cfg }), null, 1));
} else if (cmd === 'alert') {
  await ctx.notify([{ level: arg === 'urgent' ? 'urgent' : 'warn', text: process.argv[4] || '' }]);
} else if (cmd === 'note') {
  const p = ctx.store.performance(); p.notes = [...(p.notes || []), `${new Date().toISOString().slice(0, 10)}: ${arg}`].slice(-80);
  ctx.store.savePerformance(p); if (ctx.sync) await ctx.sync.push();
} else { console.error('usage: node src/agent.js brief | plan <file> | design-brief | design-apply <file> | design-fallback | review-brief script|design | review-apply script|design <file> | check |  | captions-brief | captions-apply <file> | agent-log <name> ok|problem "<summary>" | chief-brief | chief-report <file> | chief-read [n] | analysis | health | doctor [--notify] | research-save <file> | weekly | alert warn|urgent "<text>" | note "<text>"'); process.exitCode = 1; }
