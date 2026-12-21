import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/core/state.js';
import { Registry } from '../src/learn/registry.js';
import { ingestPlan } from '../src/agent/plan.js';
import { designBrief, applyDesigns, autoDesign, autoDesignDue } from '../src/agent/design.js';
import { checkScript, checkDesign, checkRender, checkPost } from '../src/agent/checks.js';
import { reviewBrief, applyReviews } from '../src/agent/review.js';
import { tick } from '../src/pipeline/tick.js';
import { daySchedule } from '../src/core/time.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));
const mk = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v10-'));
  return { store: new Store(dir), registry: new Registry({ seedsPath: new URL('../config/formats.json', import.meta.url).pathname, statePath: path.join(dir, 'reg.json') }) }; };
const NOW = new Date('2026-12-19T20:00:00Z'); // 07:00 on the 20th, Melbourne
const key = id => daySchedule('2026-12-20', cfg).find(s => s.slotId === id).key;
const SCRIPT = 'Most students lose a mark here. When you integrate six x, the answer is three x squared, but the question is not finished. Add the constant *c*, every single time, or you give the mark away. Free weekly newsletter at atomicacademics.com.au/study.';
const caption = h => [h, 'One quick fix saves a mark on every antiderivative.', 'Get one free VCE study tip a week: atomicacademics.com.au/study', '#vcemethods #vce #atar'].join('\n');
const scripted = (id, extra = {}) => ({ slot_key: key(id), subject: 'methods', subjectTag: 'VCE METHODS', hook: `Forgot plus c ${id}`, hook_structure: ['question', 'myth-bust', 'reveal', 'pov'][Number(id[1]) - 1], script: SCRIPT, caption: caption(`Forgot plus c ${id}?`), hasMaths: false,
  lesson: { question: '\\int 6x\\,dx = ?', mistake: '3x^{2}', mistakeTag: 'Missing + c (-1 mark)', working: ['6x \\to 3x^{2}'], fix: '3x^{2} + c', tip: 'Boundary given? Solve for c' }, ...extra });
const plan = (items, store, registry, extra = {}) => ingestPlan({ store, registry, cfg, brand, now: NOW, scriptsOnly: true, plan: items, ...extra });

test('script-only plan: accepted as "scripted", design fields are dropped, no format needed', async () => {
  const { store, registry } = mk();
  const r = await plan([scripted('S1', { params: { variant: 'dark' }, hypothesis: 'x', visual_variant: 'v' })], store, registry);
  assert.deepEqual(r.accepted, [key('S1')]);
  const it = store.ledger().items[0];
  assert.equal(it.status, 'scripted'); assert.equal(it.format, undefined); assert.equal(it.params, undefined); assert.equal(it.hypothesis, undefined);
  assert.match(r.warnings[0].warnings.join(), /design fields dropped/);
});

test('migration: an old-style plan that still carries a format is accepted as already designed, with a warning', async () => {
  const { store, registry } = mk();
  const r = await plan([{ ...scripted('S1'), format: 'card-trap', params: { variant: 'dark' }, hook_structure: 'question' }], store, registry);
  assert.deepEqual(r.accepted, [key('S1')]);
  assert.equal(store.ledger().items[0].status, 'planned');
  assert.match(r.warnings[0].warnings.join(), /old Content agent prompt/);
});

test('script checker: style problems never reject; they are auto-fixed once, or waived and logged', async () => {
  const { store, registry } = mk();
  const run = async it => { const r = await plan([it], store, registry); assert.equal(r.rejected.length, 0, JSON.stringify(r.rejected)); return r.waived[0]?.waived.join('; ') || 'CLEAN'; };
  assert.match(await run(scripted('S1', { script: SCRIPT.repeat(2) })), /spoken characters/);
  assert.match(await run(scripted('S1', { script: 'Hey guys in today\'s video we look at plus c and why it matters for your marks every time okay.' })), /filler|words|newsletter/);
  assert.match(await run(scripted('S1', { script: 'Too short.' })), /words/);
  assert.equal(await run(scripted('S1', { script: SCRIPT.replace('*c*', '*c') })), 'CLEAN'); // stray star removed
  assert.doesNotMatch(store.ledger().items.find(i => i.slot_key === key('S1')).script, /\*c(?!\*)/);
  assert.match(await run(scripted('S1', { script: SCRIPT + ' Join our centre for the Founders offer.' })), /centre|offer/);
  // missing newsletter line: appended as the FINAL sentence, no waiver needed
  assert.equal(await run(scripted('S1', { script: SCRIPT.replace(' Add the constant *c*, every single time, or you give the mark away. Free weekly newsletter at atomicacademics.com.au/study.', ' Add the constant *c* every time.') })), 'CLEAN');
  assert.match(store.ledger().items.find(i => i.slot_key === key('S1')).script, /newsletter at atomicacademics\.com\.au\/study\.$|atomicacademics\.com\.au\/study\.$/);
  assert.equal(await run(scripted('S1')), 'CLEAN');
  assert.match(await run(scripted('S2', { hook: scripted('S1').hook, hook_structure: 'x' })), /hook already used/);
  assert.match(await run(scripted('S2', { hook: 'Another hook entirely', hook_structure: 'question' })), /repeats the previous post/);
});

test('script checker: maths still has to pass the checker, and S4 needs no experiment fields at the script step', async () => {
  const { store, registry } = mk();
  const bad = await plan([scripted('S1', { hasMaths: true, mathChecks: [{ kind: 'derivative', expr: 'x**2', result: '3*x' }] })], store, registry);
  assert.match(bad.rejected[0].problems.join(), /maths check failed/);
  const ok = await plan([scripted('S4', { hook_structure: 'countdown' })], store, registry);
  assert.deepEqual(ok.accepted, [key('S4')]);
});

test('design stage: brief lists formats and scripts; a valid design makes the item "planned"; an invalid one is refused with reasons', async () => {
  const { store, registry } = mk();
  await plan([scripted('S1'), scripted('S2', { hook: 'Second hook here', hook_structure: 'myth-bust' })], store, registry);
  const b = designBrief({ store, registry, cfg, brand, now: NOW });
  assert.equal(b.to_design.length, 2); assert.ok(b.formats.find(f => f.id === 'card-trap').variants.includes('blue'));
  const r = applyDesigns({ store, registry, cfg, brand, now: NOW, designs: [
    { slot_key: key('S1'), format: 'card-trap', variant: 'blue', data: { title: 'FORGOT *+ c*?', cards: [] } },
    { slot_key: key('S2'), format: 'card-trap', variant: 'purple' }] });
  assert.deepEqual(r.accepted, [key('S1')]);
  assert.match(r.rejected[0].problems.join(), /variant "purple"/);
  const it = store.ledger().items.find(i => i.slot_key === key('S1'));
  assert.equal(it.status, 'planned'); assert.equal(it.params.variant, 'blue'); assert.ok(it.video_hash);
  const nope = applyDesigns({ store, registry, cfg, brand, now: NOW, designs: [{ slot_key: key('S1'), format: 'nonexistent' }] });
  assert.match(nope.rejected[0].problems.join(), /does not exist/);
});

test('design stage: back-to-back identical layouts are refused; the experiment slot must use a different format and gets its experiment fields', async () => {
  const { store, registry } = mk();
  await plan([scripted('S1'), scripted('S2', { hook: 'Second hook here', hook_structure: 'myth-bust' }), scripted('S3', { hook: 'Third hook here', hook_structure: 'reveal' }), scripted('S4', { hook: 'Fourth hook here', hook_structure: 'countdown' })], store, registry);
  const d = (id, f, v) => ({ slot_key: key(id), format: f, variant: v, data: {} });
  const r1 = applyDesigns({ store, registry, cfg, brand, now: NOW, designs: [d('S1', 'card-trap', 'dark'), d('S2', 'card-trap', 'dark')] });
  assert.match(r1.rejected[0].problems.join(), /repeats the previous post/);
  applyDesigns({ store, registry, cfg, brand, now: NOW, designs: [d('S2', 'diagram-build', 'blue'), d('S3', 'card-trap', 'clean')] });
  const same = applyDesigns({ store, registry, cfg, brand, now: NOW, designs: [d('S4', 'card-trap', 'dark')] });
  assert.match(same.rejected[0].problems.join(), /completely different/);
  const ok = applyDesigns({ store, registry, cfg, brand, now: NOW, designs: [{ ...d('S4', 'whiteboard-solve', 'cream'), problemLatex: 'y = x^2', steps: [{ latex: 'y=x^2', note: 'start' }], hypothesis: 'A handwritten solve holds attention longer' }] });
  assert.deepEqual(ok.accepted, [key('S4')]);
  const it = store.ledger().items.find(i => i.slot_key === key('S4'));
  assert.equal(it.is_experiment, true); assert.match(it.experiment_id, /-AI-\d+$/); assert.equal(it.hypothesis, 'A handwritten solve holds attention longer');
});

test('design stage: colours outside the brand palette are refused', () => {
  const { registry } = mk();
  const item = { format: 'card-trap', params: { variant: 'dark' }, palette: { bg: '#123456' }, cta: { headline: 'Free weekly study email', sub: 'atomicacademics.com.au/study' } };
  assert.match(checkDesign({ format: 'card-trap', params: { variant: 'dark' } }, { slotCfg: {}, registry, brand }).problems.join(), /closing card must show/);
  assert.match(checkDesign(item, { slotCfg: {}, registry, brand }).problems.join(), /not in the brand palette/);
  assert.equal(checkDesign({ ...item, palette: { bg: '#0C2A5E' } }, { slotCfg: {}, registry, brand }).ok, true);
});

test('fallback designer: builds a card-trap from the lesson, rotates colour, and leaves nothing it cannot build', async () => {
  const { store, registry } = mk();
  await plan([scripted('S1'), scripted('S2', { hook: 'Second hook here', hook_structure: 'myth-bust', lesson: undefined })], store, registry);
  const r = autoDesignDue({ store, registry, cfg, brand, now: NOW, rng: () => 0.3 });
  assert.deepEqual(r.accepted, [key('S1')]); assert.deepEqual(r.unresolved, [key('S2')]);
  const it = store.ledger().items.find(i => i.slot_key === key('S1'));
  assert.equal(it.format, 'card-trap'); assert.equal(it.design_by, 'auto-fallback'); assert.equal(it.data.cards[0].type, 'question');
});

test('reviewers have no veto: a failed script review auto-fixes once then waives, a failed design review sends back once then waives', async () => {
  const { store, registry } = mk();
  const noNl = SCRIPT.replace(' Free weekly newsletter at atomicacademics.com.au/study.', '');
  await plan([scripted('S1', { script: SCRIPT }), scripted('S2', { hook: 'Second hook here', hook_structure: 'myth-bust' })], store, registry);
  store.updateLedgerItem(key('S1'), { script: noNl }); // simulate a script that reached review without the closing line
  assert.equal(reviewBrief({ store, stage: 'script', cfg, now: NOW }).to_review.length, 2);
  const r = applyReviews({ store, stage: 'script', brand, cfg, now: NOW, verdicts: [{ slot_key: key('S1'), verdict: 'fail', issues: ['The script does not end with a spoken line about the free weekly newsletter at atomicacademics.com.au/study', 'The hook is weak'] }, { slot_key: key('S2'), verdict: 'pass' }, { slot_key: key('S3'), verdict: 'pass' }] });
  assert.deepEqual(r.passed, [key('S2')]); assert.equal(r.sent_back.length, 0); assert.equal(r.rejected.length, 1);
  const s1 = store.ledger().items.find(i => i.slot_key === key('S1'));
  assert.notEqual(s1.status, 'blocked'); assert.equal(s1.blockedReason, undefined);
  assert.match(s1.script, /atomicacademics\.com\.au\/study\.$/); // closing line appended as the final sentence
  assert.deepEqual(s1.waived_checks, ['The hook is weak']); // only what the fix could not resolve is waived
  applyDesigns({ store, registry, cfg, brand, now: NOW, designs: [{ slot_key: key('S2'), format: 'card-trap', variant: 'blue', data: {} }] });
  assert.equal(reviewBrief({ store, stage: 'design', cfg, now: NOW }).to_review.length, 1);
  assert.equal(applyReviews({ store, stage: 'design', now: NOW, verdicts: [{ slot_key: key('S2'), verdict: 'fail' }] }).rejected.length, 1); // fail needs an issue
  applyReviews({ store, stage: 'design', now: NOW, verdicts: [{ slot_key: key('S2'), verdict: 'fail', issues: ['Orange on cream is hard to read'] }] });
  const back = store.ledger().items.find(i => i.slot_key === key('S2'));
  assert.equal(back.status, 'scripted'); assert.equal(back.format, null); assert.deepEqual(back.design_feedback, ['Orange on cream is hard to read']);
  // second design fail: waived, the design stays, nothing is sent back
  store.updateLedgerItem(key('S2'), { status: 'planned', format: 'card-trap', params: { variant: 'blue' }, reviews: {} });
  const again = applyReviews({ store, stage: 'design', now: NOW, verdicts: [{ slot_key: key('S2'), verdict: 'fail', issues: ['Still hard to read'] }] });
  assert.equal(again.sent_back.length, 0); assert.equal(again.waived.length, 1);
  assert.equal(store.ledger().items.find(i => i.slot_key === key('S2')).status, 'planned');
});

test('render checker judges measurements: black frames, frozen picture, dead air, quiet, clipping, pacing', () => {
  const good = { durationSec: 24, meanVolumeDb: -20, maxVolumeDb: -3, blackSec: 0, frozenSec: 0.5, silentLongestSec: 1, distinctFrames: 8, speechSec: 18 };
  const slotCfg = { durationSec: [20, 30] };
  assert.equal(checkRender(good, { slotCfg, scriptChars: 230 }).ok, true);
  assert.match(checkRender({ ...good, blackSec: 2 }, { slotCfg }).problems.join(), /black/);
  assert.match(checkRender({ ...good, frozenSec: 5 }, { slotCfg }).problems.join(), /frozen/);
  assert.match(checkRender({ ...good, silentLongestSec: 6 }, { slotCfg }).problems.join(), /silence/);
  assert.match(checkRender({ ...good, meanVolumeDb: -50 }, { slotCfg }).problems.join(), /quiet/);
  assert.match(checkRender({ ...good, distinctFrames: 1 }, { slotCfg }).problems.join(), /still image/);
  assert.match(checkRender({ ...good, durationSec: 40 }, { slotCfg }).problems.join(), /duration/);
  assert.match(checkRender({ ...good, maxVolumeDb: 0 }, { slotCfg }).warnings.join(), /clip/);
  assert.match(checkRender({ ...good, speechSec: 6 }, { slotCfg, scriptChars: 230 }).warnings.join(), /pacing/);
});

test('post checker: needs PUBLISHED, a media id and a stored video; warns when late or posted on a draft caption', () => {
  const item = { scheduledAt: '2026-12-20T00:00:00Z', videoUrl: 'x', caption_final: false };
  assert.equal(checkPost({ item, slotState: { status: 'PUBLISHED', ig_media_id: '1', published_at: '2026-12-20T00:02:00Z' } }).ok, true);
  assert.match(checkPost({ item, slotState: { status: 'FAILED' } }).problems.join(), /not PUBLISHED/);
  assert.match(checkPost({ item, slotState: { status: 'PUBLISHED', published_at: '2026-12-20T00:02:00Z' } }).problems.join(), /media id/);
  assert.match(checkPost({ item, slotState: { status: 'PUBLISHED', ig_media_id: '1', published_at: '2026-12-20T01:00:00Z' } }).warnings.join(), /late/);
});

test('tick: dresses a waiting script with the fallback designer, refuses to post an undesigned one when due, and a failed render check stops the upload', async () => {
  const { store, registry } = mk();
  await plan([scripted('S1')], store, registry);
  const noon = new Date('2026-12-19T20:05:00Z');
  const produced = []; const uploaded = [];
  const produce = async item => { produced.push(item.slot_key); return { out: '/tmp/x.mp4', durationSec: 24, spec: { ok: true }, voice: { engine: 'elevenlabs' } }; };
  const uploader = { put: async (f, k) => { uploaded.push(k); return `https://v/${k}`; } };
  const lease = { acquire: async () => ({ ok: true }), release: async () => {}, renew: async () => {} };
  const baseCfg = { ...cfg, launchAt: null };
  const res = await tick({ store, lease, publisher: {}, produce, uploader, cfg: baseCfg, brand, runnerId: 't', now: () => noon,
    designer: t => autoDesignDue({ store, registry, cfg: baseCfg, brand, now: t, rng: () => 0.3 }),
    inspect: async () => ({ durationSec: 24, meanVolumeDb: -20, maxVolumeDb: -3, blackSec: 5, frozenSec: 0, silentLongestSec: 0, distinctFrames: 8 }) });
  assert.ok(res.events.find(e => e.outcome === 'DESIGNED_BY_FALLBACK'));
  assert.deepEqual(uploaded, []); // render check failed: nothing uploaded
  assert.match(res.alerts.map(a => a.text).join(), /render check failed/);
});
