import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zonedToUtc, daySchedule, addDays, localDate, minutesLate } from '../src/core/time.js';
import { Store } from '../src/core/state.js';
import { FileLease } from '../src/core/lease.js';
import { videoHash, checkAntiRepetition, validateCaption, validateItem } from '../src/core/rules.js';

const slotsCfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reels-'));

const goodCaption = [
  'Methods students lose marks on this one step every year',
  'Learn the exam trap and fix it in under a minute.',
  'Small classes of 10 mean every mistake gets caught.',
  'Book your first week free at atomicacademics.com.au/study',
  '#vce #methods #vcemethods #atar #melbourne'
].join('\n');

test('Melbourne summer time (AEDT, UTC+11)', () => {
  assert.equal(zonedToUtc('2026-12-19', '07:30').toISOString(), '2026-12-18T20:30:00.000Z');
});

test('Melbourne winter time (AEST, UTC+10)', () => {
  assert.equal(zonedToUtc('2027-07-01', '07:30').toISOString(), '2027-06-30T21:30:00.000Z');
});

test('daylight saving ends 4 Apr 2027: 07:30 that morning is AEST', () => {
  assert.equal(zonedToUtc('2027-04-04', '07:30').toISOString(), '2027-04-03T21:30:00.000Z');
  assert.equal(zonedToUtc('2027-04-03', '07:30').toISOString(), '2027-04-02T20:30:00.000Z');
});

test('day schedule has the four slots in order', () => {
  const s = daySchedule('2026-12-19', slotsCfg);
  assert.deepEqual(s.map(x => x.slotId), ['S1', 'S2', 'S3', 'S4']);
  assert.equal(s[3].experiment, true);
  assert.ok(s[0].scheduledAt < s[1].scheduledAt && s[2].scheduledAt < s[3].scheduledAt);
  assert.equal(localDate(s[3].scheduledAt), '2026-12-19');
});

test('addDays and minutesLate', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(minutesLate(new Date('2026-12-19T00:00:00Z'), new Date('2026-12-19T00:15:00Z')), 15);
});

test('state machine allows the happy path and blocks illegal moves', () => {
  const s = new Store(tmp());
  s.upsertSlot('k1', { key: 'k1' });
  s.transition('k1', 'LEASED', { runner: 'neo' });
  s.transition('k1', 'CONTAINER_CREATED', { container_id: 'c1' });
  s.transition('k1', 'PUBLISHED', { ig_media_id: 'm1' });
  assert.equal(s.getSlot('k1').status, 'PUBLISHED');
  assert.throws(() => s.transition('k1', 'PENDING'), /Illegal transition/);
});

test('FAILED and MISSED are terminal so the pipeline continues', () => {
  const s = new Store(tmp());
  s.upsertSlot('k2', { key: 'k2' });
  s.transition('k2', 'FAILED', { error: 'boom' });
  assert.throws(() => s.transition('k2', 'LEASED'), /Illegal transition/);
  s.upsertSlot('k3', { key: 'k3' });
  s.transition('k3', 'MISSED');
  assert.throws(() => s.transition('k3', 'LEASED'), /Illegal transition/);
});

test('crash recovery: a CONTAINER_CREATED slot can be re-leased by the other runner', () => {
  const s = new Store(tmp());
  s.upsertSlot('k4', { key: 'k4' });
  s.transition('k4', 'LEASED');
  s.transition('k4', 'CONTAINER_CREATED', { container_id: 'c9' });
  s.transition('k4', 'LEASED', { runner: 'github' });
  assert.equal(s.getSlot('k4').container_id, 'c9');
});

test('state files are written atomically and survive reload', () => {
  const dir = tmp();
  new Store(dir).upsertSlot('k5', { key: 'k5', hello: 1 });
  assert.equal(new Store(dir).getSlot('k5').hello, 1);
  assert.equal(fs.readdirSync(dir).filter(f => f.endsWith('.tmp')).length, 0);
});

test('publish log keeps csv and json in step, with quoting', () => {
  const s = new Store(tmp());
  s.appendPublishLog({ slot_key: 'a', status: 'PUBLISHED', error: 'has, comma and "quote"' });
  const csv = fs.readFileSync(s.file('publish_log.csv'), 'utf8').trim().split('\n');
  assert.equal(csv.length, 2);
  assert.ok(csv[1].includes('"has, comma and ""quote"""'));
  assert.equal(s.readJson('publish_log.json', []).length, 1);
});

test('lease: second runner is refused until expiry, then can take over', () => {
  let now = new Date('2026-12-19T00:00:00Z');
  const lease = new FileLease(tmp(), () => now);
  assert.equal(lease.acquire('slot', 'neo', 60).ok, true);
  const r = lease.acquire('slot', 'github', 60);
  assert.equal(r.ok, false);
  assert.equal(r.holder, 'neo');
  assert.equal(lease.acquire('slot', 'neo', 60).ok, true, 'holder can renew');
  now = new Date('2026-12-19T00:02:00Z');
  assert.equal(lease.acquire('slot', 'github', 60).ok, true, 'expired lease can be taken');
});

test('video hash ignores case and spacing but not format', () => {
  const a = { script: 'Find  the DERIVATIVE', format: 'whiteboard-solve' };
  const b = { script: 'find the derivative', format: 'whiteboard-solve' };
  const c = { script: 'find the derivative', format: 'spot-the-mistake' };
  assert.equal(videoHash(a), videoHash(b));
  assert.notEqual(videoHash(a), videoHash(c));
});

test('anti-repetition blocks duplicate hash within 7 days, allows it after', () => {
  const item = { script: 'x', format: 'whiteboard-solve', hook_structure: 'question', scheduledAt: '2026-12-20T00:00:00Z' };
  const old = { video_hash: videoHash(item), hook_structure: 'reveal', format: 'text-thread', scheduledAt: '2026-12-15T00:00:00Z' };
  assert.equal(checkAntiRepetition(item, [old], slotsCfg).ok, false);
  const older = { ...old, scheduledAt: '2026-12-01T00:00:00Z' };
  assert.equal(checkAntiRepetition(item, [older], slotsCfg).ok, true);
});

test('anti-repetition blocks back-to-back hook structure and format', () => {
  const item = { script: 'y', format: 'whiteboard-solve', hook_structure: 'question', scheduledAt: '2026-12-20T02:00:00Z' };
  const prev = { video_hash: 'zzz', hook_structure: 'question', format: 'text-thread', scheduledAt: '2026-12-20T00:00:00Z' };
  const r = checkAntiRepetition(item, [prev], slotsCfg);
  assert.equal(r.ok, false);
  assert.match(r.reasons[0], /hook structure/);
  const prev2 = { ...prev, hook_structure: 'reveal', format: 'whiteboard-solve' };
  assert.match(checkAntiRepetition(item, [prev2], slotsCfg).reasons[0], /layout/);
  const prev3 = { ...prev, hook_structure: 'reveal', format: 'text-thread' };
  assert.equal(checkAntiRepetition(item, [prev3], slotsCfg).ok, true);
});

test('same format in a different visual variant (navy then cream) counts as a different layout', () => {
  const item = { script: 'y', format: 'whiteboard-solve', params: { variant: 'cream' }, hook_structure: 'question', scheduledAt: '2026-12-20T02:00:00Z' };
  const prev = { video_hash: 'zzz', hook_structure: 'reveal', format: 'whiteboard-solve', params: { variant: 'navy' }, scheduledAt: '2026-12-20T00:00:00Z' };
  assert.equal(checkAntiRepetition(item, [prev], slotsCfg).ok, true);
  assert.equal(checkAntiRepetition({ ...item, params: { variant: 'navy' } }, [prev], slotsCfg).ok, false);
});

test('a good caption passes', () => {
  assert.deepEqual(validateCaption(goodCaption, brand), { ok: true, problems: [] });
});

test('caption rules: long hook, no CTA, too many hashtags and emojis, US spelling', () => {
  const bad = ['A'.repeat(130), 'We love math 😀😀😀😀', 'Pick your favorite color', '#a #b #c #d #e #f #g #h #i'].join('\n');
  const r = validateCaption(bad, brand);
  assert.equal(r.ok, false);
  const text = r.problems.join(' | ');
  for (const needle of ['hook is 130', 'hashtags', 'emojis', 'missing CTA', 'US spelling "math"', 'US spelling "color"', 'US spelling "favorite"']) {
    assert.ok(text.includes(needle), `expected "${needle}" in: ${text}`);
  }
});

test('"maths" is fine because it is Australian English', () => {
  const c = goodCaption.replace('Methods students', 'Maths students');
  assert.equal(validateCaption(c, brand).ok, true);
});

const exp = { script: 's', caption: goodCaption, format: 'kinetic-type', hook_structure: 'reveal', subject: 'methods' };

test('experiment slot needs all four tags and a well-formed id', () => {
  const slot = { experiment: true };
  assert.equal(validateItem(exp, slot, brand).ok, false);
  const full = { ...exp, is_experiment: true, experiment_id: 'Methods-2021-Q9c-exam-trap-AI-5', hypothesis: 'Countdown lifts watch time', visual_variant: 'countdown-cream' };
  assert.equal(validateItem(full, slot, brand).ok, true);
  assert.equal(validateItem({ ...full, experiment_id: 'bad id' }, slot, brand).ok, false);
});

test('unverifiable statistic claims need a recorded basis', () => {
  const claim = { ...exp, script: '80% of students get this wrong' };
  assert.match(validateItem(claim, { experiment: false }, brand).problems.join(), /claimBasis/);
  assert.equal(validateItem({ ...claim, claimBasis: 'VCAA 2021 Exam 1 examiner report, Q9c' }, { experiment: false }, brand).ok, true);
});

test('maths content must be verified before it can render', () => {
  const m = { ...exp, hasMaths: true };
  assert.match(validateItem(m, { experiment: false }, brand).problems.join(), /maths answer not verified/);
  assert.equal(validateItem({ ...m, mathsVerified: true }, { experiment: false }, brand).ok, true);
});
