// POSTING RULES (docs/POSTING_RULES.md): a failed check never stops a post; only unverified maths does.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tick } from '../src/pipeline/tick.js';
import { Store } from '../src/core/state.js';
import { FileLease } from '../src/core/lease.js';
import { MetaPublisher } from '../src/publish/meta.js';
import { sampleItem } from '../src/samples.js';
import { daySchedule } from '../src/core/time.js';
import { classify, autoFix, fixOnce, waivedReasons } from '../src/core/waive.js';
import { fallbackBank, buildFallback } from '../src/core/fallback.js';
import { checkScript } from '../src/agent/checks.js';
import { validateItem } from '../src/core/rules.js';
import { healthReport } from '../src/agent/health.js';
import { runMathChecks } from '../src/agent/mathcheck.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));
const NOW = new Date('2026-12-19T20:35:00Z'); // 07:35 Melbourne on 20 Dec: S1 is due
const slotOf = (date, id) => daySchedule(date, cfg).find(s => s.slotId === id);
const item = (date, id, over = {}) => { const s = slotOf(date, id); return { ...sampleItem, slot_key: s.key, scheduledAt: s.scheduledAt.toISOString(), hook_structure: `hs-${id}`, format: 'card-trap', script: `${sampleItem.script} ${s.key}`, ...over }; };
function env(now = NOW) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-pr-'));
  const store = new Store(dir); const lease = new FileLease(dir); let n = 0;
  const fetchImpl = async (url, init = {}) => { const p = new URL(url).pathname; const j = b => ({ ok: true, status: 200, json: async () => b });
    if (p.endsWith('content_publishing_limit')) return j({ data: [{ quota_usage: 0, config: { quota_total: 100 } }] });
    if (p.endsWith('/media_publish')) return j({ id: `m${++n}` }); if (p.endsWith('/media')) return j({ id: `c${n + 1}` }); return j({ status_code: 'FINISHED' }); };
  const publisher = new MetaPublisher({ igUserId: '1', token: 't', fetchImpl, sleep: async () => {}, retryCfg: cfg.retry });
  const rendered = [];
  const produce = async (it, { slotKey }) => { rendered.push({ slotKey, it }); return { out: `/tmp/${slotKey}.mp4`, durationSec: 15, voice: { engine: 'piper' }, spec: { ok: true, problems: [] } }; };
  const uploader = { put: async (_f, key) => `https://cdn.example/${key}` };
  return { store, rendered, run: (extra = {}) => tick({ store, lease, publisher, produce, uploader, cfg, brand, runnerId: 'neo', now: () => now, ...extra }) };
}

test('classify: only maths and "nothing to render" are hard; everything else is soft', () => {
  const c = classify(['maths answer not verified', 'maths check failed: x', 'hasMaths but no mathChecks supplied', 'missing script', 'script is empty', 'the script must end by saying the free weekly newsletter', 'hook is 130 chars (max 125)', 'mentions the centre']);
  assert.equal(c.maths.length, 3); assert.equal(c.unrenderable.length, 2); assert.equal(c.soft.length, 3);
});

test('autoFix: appends the spoken newsletter line as the FINAL sentence, fixes the caption address and stray stars, once', () => {
  const it = { slot_key: '2026-12-23-S4', script: 'Three integration traps. One: forgetting plus c. Two: the *new power', caption: 'Hook line\nA benefit line.\n#vce #studytips #atar' };
  const { item: f, fixes } = autoFix(it, brand);
  assert.match(f.script, /newsletter at atomicacademics\.com\.au\/study\.$/); assert.ok(!f.script.includes('*'));
  assert.match(f.caption, /atomicacademics\.com\.au\/study\n#vce/);
  assert.equal(fixes.length, 3);
  assert.deepEqual(autoFix(f, brand).fixes, [], 'a second pass changes nothing');
});

test('fixOnce reports what is still wrong after the single fix', () => {
  const long = 'word '.repeat(60);
  const r = fixOnce({ script: long, caption: 'h\nb\natomicacademics.com.au/study\n#a #b #c', hook: 'h' }, { maxScriptChars: 250 }, brand);
  assert.ok(r.fixes.length >= 1); assert.match(r.remaining.join(), /spoken characters/);
});

test('every fallback Reel is complete: passes the script and item checks, ends on the newsletter, maths verifies in SymPy', async () => {
  for (const r of fallbackBank()) {
    const it = { ...r, slot_key: '2026-12-22-S1', scheduledAt: '2026-12-22T20:30:00Z', format: 'card-trap', mathsVerified: r.hasMaths ? true : undefined };
    const slot = { ...slotOf('2026-12-22', 'S1') };
    const sc = checkScript(it, cfg.slots.find(s => s.id === 'S1'), brand);
    assert.deepEqual(sc.problems, [], `${r.id}: ${sc.problems.join('; ')}`);
    assert.deepEqual(validateItem(it, slot, brand).problems, [], r.id);
    assert.match(r.script.replace(/\*/g, ''), /newsletter at atomicacademics\.com\.au\/study\.$/, r.id);
    if (r.hasMaths) assert.equal((await runMathChecks(r.mathChecks)).ok, true, `${r.id} maths`);
  }
});

test('buildFallback never returns unverified maths, even when the maths checker is down', async () => {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'fb-')));
  const down = async () => ({ ok: false, results: [], error: 'python missing' });
  for (const k of ['2026-12-22-S1', '2026-12-22-S2', '2026-12-22-S3', '2026-12-22-S4', '2026-12-23-S1']) {
    const fb = await buildFallback({ slotKey: k, scheduledAt: slotOf(k.slice(0, 10), k.slice(-2)).scheduledAt, store, cfg, mathRunner: down });
    assert.equal(fb.hasMaths, false, k);
  }
});

test('buildFallback respects the slot: S4 gets experiment fields, and the hook is not one used in the last 14 days', async () => {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'fb-')));
  for (const r of fallbackBank().slice(0, 7)) store.addLedgerItem({ slot_key: `2026-12-2${fallbackBank().indexOf(r) + 1}-S1`, scheduledAt: `2026-12-2${fallbackBank().indexOf(r) + 1}T20:30:00Z`, hook: r.hook, status: 'planned' });
  const k = '2026-12-23-S4';
  const fb = await buildFallback({ slotKey: k, scheduledAt: slotOf('2026-12-23', 'S4').scheduledAt, store, cfg });
  assert.equal(fb.hook, fallbackBank()[7].hook); assert.equal(fb.is_experiment, true); assert.match(fb.experiment_id, /-AI-\d+$/);
});

test('tick: an old "blocked" slot is released and posts, with the old reason shown on the phone', async () => {
  const e = env();
  e.store.addLedgerItem(item('2026-12-20', 'S1', { status: 'blocked', blockedReason: 'script review failed: weak hook', reviews: { script: { verdict: 'fail', issues: ['weak hook'] } } }));
  const r = await e.run();
  assert.equal(e.store.getSlot('2026-12-20-S1').status, 'PUBLISHED');
  assert.notEqual(e.store.ledger().items[0].status, 'blocked');
  assert.ok(r.alerts.some(a => a.level === 'posted' && /Posted despite failed check: .*weak hook/.test(a.text)));
});

test('tick: a missing newsletter line is fixed before render, so the post carries no waiver for it', async () => {
  const e = env();
  e.store.addLedgerItem(item('2026-12-20', 'S1', { script: 'Differentiate e to the three x. Most students write e to the three x again and lose a mark. The chain rule multiplies by the derivative of the inside, so the answer is three e to the three x.' }));
  const r = await e.run();
  assert.match(e.rendered[0].it.script, /newsletter at atomicacademics\.com\.au\/study\.$/);
  const posted = r.alerts.find(a => a.level === 'posted');
  assert.doesNotMatch(posted.text, /despite/);
});

test('tick: a script that is still wrong after the fix posts anyway, with the reason in the alert and the health report', async () => {
  const e = env();
  e.store.addLedgerItem(item('2026-12-20', 'S1', { script: `${sampleItem.script} Join our centre for the Founders offer.` }));
  const r = await e.run();
  assert.equal(e.store.getSlot('2026-12-20-S1').status, 'PUBLISHED');
  assert.match(r.alerts.find(a => a.level === 'posted').text, /posted despite failed check: .*centre/i);
  const h = healthReport({ store: e.store, cfg, now: new Date('2026-12-19T21:00:00Z') });
  assert.ok(h.findings.some(f => f.code === 'WAIVED_CHECKS' && /centre/.test(f.message)));
});

test('tick: a script with no design is dressed from its lesson; with no lesson it is swapped for a fallback; both post', async () => {
  const e = env();
  e.store.addLedgerItem({ ...item('2026-12-20', 'S1'), status: 'scripted', format: undefined, lesson: { question: 'x', mistake: 'y', fix: 'z' } });
  const r = await e.run();
  assert.ok(r.events.some(x => x.slot === '2026-12-20-S1' && x.outcome === 'PUBLISHED'));
  assert.equal(e.store.ledger().items[0].design_by, 'posting-fallback');
  const f = env();
  f.store.addLedgerItem({ ...item('2026-12-20', 'S1'), status: 'scripted', format: undefined, lesson: undefined, hook: 'No lesson here' });
  const r2 = await f.run();
  assert.ok(r2.events.some(x => x.slot === '2026-12-20-S1' && x.outcome === 'PUBLISHED'));
  assert.ok(f.store.ledger().items[0].fallback_id);
});

test('tick: maths that SymPy confirms is re-verified and posts as written; maths that fails is swapped for a different question', async () => {
  const good = env();
  good.store.addLedgerItem(item('2026-12-20', 'S1', { hasMaths: true, mathsVerified: false, mathChecks: [{ kind: 'derivative', expr: 'exp(3*x)', result: '3*exp(3*x)', var: 'x' }] }));
  await good.run();
  const g = good.store.ledger().items[0]; assert.equal(g.mathsVerified, true); assert.equal(g.fallback_id, undefined);
  const bad = env();
  bad.store.addLedgerItem(item('2026-12-20', 'S1', { hasMaths: true, mathsVerified: false, mathChecks: [{ kind: 'derivative', expr: 'exp(3*x)', result: 'exp(3*x)', var: 'x' }] }));
  const r = await bad.run();
  const b = bad.store.ledger().items[0];
  assert.ok(b.fallback_id); assert.ok(!b.hasMaths || b.mathsVerified === true);
  assert.equal(bad.store.getSlot('2026-12-20-S1').status, 'PUBLISHED');
  assert.match(r.alerts.find(a => a.level === 'posted').text, /despite failed check: replaced with a fallback Reel: maths answer could not be verified/);
});

test('waivedReasons: reads waived_checks, and legacy failed reviews that predate waivers', () => {
  assert.deepEqual(waivedReasons({ waived_checks: ['a'] }), ['a']);
  assert.deepEqual(waivedReasons({ reviews: { script: { verdict: 'fail', issues: ['weak hook'] } } }), ['script review: weak hook']);
  assert.deepEqual(waivedReasons({ reviews: { script: { verdict: 'pass' } } }), []);
});
