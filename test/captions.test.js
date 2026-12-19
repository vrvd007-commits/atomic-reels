import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/core/state.js';
import { captionBrief, applyCaptions } from '../src/agent/captions.js';
import { daySchedule } from '../src/core/time.js';
import { sampleItem } from '../src/samples.js';
import { MetaPublisher } from '../src/publish/meta.js';
import { aggregate } from '../src/learn/score.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));
const NOW = new Date('2026-12-19T20:00:00Z');
const cap = (hook, tags = '#vce #vcemethods #atar') => [hook, 'Small classes of 10 catch every slip early.', 'Book your first week free at atomicacademics.com.au/study', tags].join('\n');
function setup(n = 2) {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'c-')));
  const keys = daySchedule('2026-12-20', cfg).slice(0, n).map(s => s.key);
  keys.forEach((k, i) => store.addLedgerItem({ ...sampleItem, slot_key: k, scheduledAt: daySchedule('2026-12-20', cfg)[i].scheduledAt.toISOString(), status: 'planned', caption: cap(`Draft hook ${i}`) }));
  return { store, keys };
}

test('captions: hashtag rule is 3 to 5 and 6 is refused', () => {
  const { store, keys } = setup(1);
  const bad = applyCaptions({ store, brand, cfg, now: NOW, updates: [{ slot_key: keys[0], caption: cap('A fresh hook', '#a #b #c #d #e #f') }] });
  assert.match(bad.rejected[0].problems.join(), /6 hashtags \(need 3-5\)/);
  assert.equal(applyCaptions({ store, brand, cfg, now: NOW, updates: [{ slot_key: keys[0], caption: cap('A fresh hook', '#a #b #c #d #e') }] }).accepted.length, 1);
  assert.equal(applyCaptions({ store, brand, cfg, now: NOW, updates: [{ slot_key: keys[0], caption: cap('Another fresh hook', '#a #b') }] }).accepted.length, 0, '2 tags is too few');
});

test('captions: accepted caption is stored with its tags and marked final; drafts are listed until then', () => {
  const { store, keys } = setup(2);
  assert.equal(captionBrief({ store, brand, cfg, now: NOW }).to_write.length, 2);
  const r = applyCaptions({ store, brand, cfg, now: NOW, updates: [{ slot_key: keys[0], caption: cap('Why marks vanish on one step', '#VCE #vcemethods #atar') }] });
  assert.deepEqual(r.accepted, [keys[0]]);
  const it = store.ledger().items.find(i => i.slot_key === keys[0]);
  assert.deepEqual(it.hashtags, ['#vce', '#vcemethods', '#atar']); assert.equal(it.caption_final, true);
  assert.deepEqual(captionBrief({ store, brand, cfg, now: NOW }).to_write.map(x => x.slot_key), [keys[1]]);
});

test('captions: duplicate hooks, identical captions and repeated tags are refused; one bad item does not block another', () => {
  const { store, keys } = setup(2);
  const c1 = cap('Same hook as before'); 
  applyCaptions({ store, brand, cfg, now: NOW, updates: [{ slot_key: keys[0], caption: c1 }] });
  const r = applyCaptions({ store, brand, cfg, now: NOW, updates: [{ slot_key: keys[1], caption: c1 }, { slot_key: keys[1], caption: cap('Brand new hook', '#a #a #b') }, { slot_key: keys[1], caption: cap('Third try hook', '#a #b #c') }] });
  assert.match(r.rejected[0].problems.join(), /identical|hook line was used/);
  assert.match(r.rejected[1].problems.join(), /repeated hashtag/);
  assert.deepEqual(r.accepted, [keys[1]]);
});

test('captions: cannot touch a slot that is already being published, is past, or does not exist', () => {
  const { store, keys } = setup(2);
  store.upsertSlot(keys[0], { key: keys[0], status: 'CONTAINER_CREATED', scheduledAt: NOW.toISOString() });
  const r = applyCaptions({ store, brand, cfg, now: NOW, updates: [{ slot_key: keys[0], caption: cap('Late edit hook') }, { slot_key: 'nope', caption: cap('x') }] });
  assert.equal(r.accepted.length, 0); assert.equal(r.rejected.length, 2);
  const later = applyCaptions({ store, brand, cfg, now: new Date('2026-12-20T05:00:00Z'), updates: [{ slot_key: keys[1], caption: cap('Too late hook') }] });
  assert.equal(later.accepted.length, 0);
});

test('hashtag learning: tags are scored like formats and feed the brief', () => {
  const { store } = setup(1);
  const mk = (id, tags, reach) => ({ video_id: id, format: 'f', hook_structure: 'q', design_elements: [], hashtags: tags, slot_id: 'S1', published_at: '2026-12-15T00:00:00Z', duration_sec: 16, metrics: { reach, plays: reach, shares: 1, saves: 1, follows: 0, avg_watch_sec: 8, age_hours: 72 } });
  const recs = [mk('a', ['#good', '#x'], 5000), mk('b', ['#good'], 4000), mk('c', ['#bad'], 100), mk('d', ['#bad', '#x'], 150), mk('e', ['#mid'], 1000), mk('f', ['#mid'], 1100)];
  const agg = aggregate(recs, { now: NOW });
  assert.ok(agg.get('tag:#good').shrunk > agg.get('tag:#bad').shrunk);
  const p = store.performance(); p.videos = recs; store.savePerformance(p);
  const b = captionBrief({ store, brand, cfg, now: NOW });
  assert.equal(b.hashtag_performance[0].tag, '#good');
});

test('AI label: is_ai_generated is sent when creating the container, and only then', async () => {
  const seen = [];
  const mk = ai => new MetaPublisher({ igUserId: '1', token: 't', isAiGenerated: ai, fetchImpl: async (u, i) => { seen.push(String(i.body)); return { ok: true, json: async () => ({ id: 'c1' }) }; } });
  await mk(true).createContainer({ videoUrl: 'https://x/v.mp4', caption: 'c' });
  await mk(false).createContainer({ videoUrl: 'https://x/v.mp4', caption: 'c' });
  assert.match(seen[0], /is_ai_generated=true/); assert.doesNotMatch(seen[1], /is_ai_generated/);
});

test('ramp-up (when switched on): only two slots a day for the first week after launch, then four', () => {
  const c = { ...cfg, launchAt: '2026-12-20T07:30:00+11:00', ramp: { days: 7, slots: ['S2', 'S4'] } };
  assert.deepEqual(daySchedule('2026-12-20', c).map(s => s.slotId), ['S2', 'S4']);
  assert.deepEqual(daySchedule('2026-12-26', c).map(s => s.slotId), ['S2', 'S4']);
  assert.equal(daySchedule('2026-12-27', c).length, 4);
  assert.equal(daySchedule('2026-12-19', c).length, 4, 'before launch is unaffected (those slots are ignored by launchAt instead)');
  assert.equal(daySchedule('2026-12-20', cfg).length, 4, 'no launchAt means no ramp');
});

test('ramp is off in the shipped config: all four slots post from the first day', () => {
  const c = { ...cfg, launchAt: '2026-12-20T07:30:00+11:00' };
  assert.equal(daySchedule('2026-12-20', c).length, 4);
});
