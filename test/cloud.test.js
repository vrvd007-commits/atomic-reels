import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handle } from '../cloud/worker/index.js';
import { RemoteLease, WorkerUploader, DryRunPublisher } from '../src/core/remote.js';
import { RemoteSync, mergeSlots, mergeLog, mergeLedger, mergePerf, mergeHeartbeat } from '../src/core/sync.js';
import { sendAlerts } from '../src/core/alerts.js';
import { runTick } from '../src/runner.js';
import { Store } from '../src/core/state.js';
import { sampleItem } from '../src/samples.js';
import { daySchedule } from '../src/core/time.js';

class FakeR2 {
  constructor() { this.m = new Map(); this.n = 0; }
  async head(k) { const o = this.m.get(k); return o ? { etag: o.etag, httpEtag: `"${o.etag}"`, size: o.bytes.length } : null; }
  async get(k, opts) {
    const o = this.m.get(k); if (!o) return null;
    const bytes = opts?.range ? o.bytes.subarray(opts.range.offset, opts.range.offset + opts.range.length) : o.bytes;
    return { etag: o.etag, size: o.bytes.length, body: bytes, text: async () => Buffer.from(bytes).toString() };
  }
  async put(k, v, opts) {
    const cur = this.m.get(k); const c = opts?.onlyIf;
    if (c?.etagMatches && (!cur || cur.etag !== c.etagMatches)) return null;
    if (c?.etagDoesNotMatch === '*' && cur) return null;
    const bytes = Buffer.from(typeof v === 'string' ? v : new Uint8Array(v));
    const etag = `e${++this.n}`; this.m.set(k, { bytes, etag }); return { etag };
  }
}
class QuotedFakeR2 extends FakeR2 { // a bucket whose etagMatches only accepts the quoted httpEtag form
  async put(k, v, opts) { const c = opts?.onlyIf; if (c?.etagMatches) { const cur = this.m.get(k); if (!cur || `"${cur.etag}"` !== c.etagMatches) return null; return super.put(k, v, { ...opts, onlyIf: { etagMatches: cur.etag } }); } return super.put(k, v, opts); }
}
const TOKEN = 'secret';
function hub(clock = { t: Date.parse('2026-12-20T00:00:00Z') }) {
  const env = { BUCKET: new FakeR2(), WORKER_TOKEN: TOKEN };
  const fetchImpl = async (url, init = {}) => handle(new Request(url, init), env, () => clock.t);
  return { env, fetchImpl, clock, base: 'https://hub.test' };
}
const auth = { authorization: `Bearer ${TOKEN}` };

test('worker: private endpoints need the token, videos are public to read', async () => {
  const h = hub();
  assert.equal((await h.fetchImpl(`${h.base}/state/slots.json`)).status, 401);
  assert.equal((await h.fetchImpl(`${h.base}/v/a.mp4`, { method: 'PUT', body: 'x' })).status, 401);
  await h.fetchImpl(`${h.base}/v/a.mp4`, { method: 'PUT', headers: auth, body: Buffer.from('0123456789') });
  assert.equal((await h.fetchImpl(`${h.base}/v/a.mp4`)).status, 200);
});

test('worker: video serves ranges, HEAD, and rejects path tricks', async () => {
  const h = hub();
  await h.fetchImpl(`${h.base}/v/reels/a.mp4`, { method: 'PUT', headers: auth, body: Buffer.from('0123456789') });
  const r = await h.fetchImpl(`${h.base}/v/reels/a.mp4`, { headers: { range: 'bytes=2-5' } });
  assert.equal(r.status, 206); assert.equal(await r.text(), '2345'); assert.equal(r.headers.get('content-range'), 'bytes 2-5/10');
  const hd = await h.fetchImpl(`${h.base}/v/reels/a.mp4`, { method: 'HEAD' });
  assert.equal(hd.headers.get('content-length'), '10'); assert.equal(hd.headers.get('content-type'), 'video/mp4');
  assert.equal((await h.fetchImpl(`${h.base}/v/..%2Fsecret`)).status, 400);
  assert.equal((await h.fetchImpl(`${h.base}/v/reels/missing.mp4`)).status, 404);
});

test('worker: state files are compare-and-swap', async () => {
  const h = hub(); const put = (body, hdr) => h.fetchImpl(`${h.base}/state/x.json`, { method: 'PUT', headers: { ...auth, ...hdr }, body });
  assert.equal((await put('{}', {})).status, 428);
  const c = await put('{"a":1}', { 'if-none-match': '*' }); assert.equal(c.status, 200);
  assert.equal((await put('{"a":2}', { 'if-none-match': '*' })).status, 412);
  const etag = c.headers.get('etag');
  assert.equal((await put('{"a":3}', { 'if-match': etag })).status, 200);
  assert.equal((await put('{"a":4}', { 'if-match': etag })).status, 412, 'stale etag');
});

test('worker: a quoted or weak ETag from the network still works as If-Match', async () => {
  const h = hub(); const put = (body, hdr) => h.fetchImpl(`${h.base}/state/y.json`, { method: 'PUT', headers: { ...auth, ...hdr }, body });
  const c = await put('{"a":1}', { 'if-none-match': '*' });
  const e1 = c.headers.get('etag');
  const w = await put('{"a":2}', { 'if-match': `W/"${e1}"` });
  assert.equal(w.status, 200, 'weak quoted etag accepted');
  const e2 = w.headers.get('etag');
  assert.equal((await put('{"a":3}', { 'if-match': `"${e2}"` })).status, 200, 'quoted etag accepted');
});

test('leases: one holder, expiry, release, and a simultaneous race has exactly one winner', async () => {
  const h = hub(); const mk = () => new RemoteLease({ baseUrl: h.base, token: TOKEN, fetchImpl: h.fetchImpl });
  const L = mk();
  assert.equal((await L.acquire('slot1', 'neo', 600)).ok, true);
  const blocked = await L.acquire('slot1', 'github', 600);
  assert.equal(blocked.ok, false); assert.equal(blocked.holder, 'neo');
  assert.equal((await L.acquire('slot1', 'neo', 600)).ok, true, 'holder can renew');
  h.clock.t += 601000;
  assert.equal((await L.acquire('slot1', 'github', 600)).ok, true, 'expired lease can be taken');
  await L.release('slot1', 'github');
  assert.equal((await L.acquire('slot1', 'neo', 600)).ok, true);
  const results = await Promise.all([mk().acquire('race', 'neo', 600), mk().acquire('race', 'github', 600), mk().acquire('race', 'third', 600)]);
  assert.equal(results.filter(r => r.ok).length, 1);
});

test('uploader returns the public URL', async () => {
  const h = hub(); const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'u-')), 'v.mp4'); fs.writeFileSync(f, 'abc');
  const u = new WorkerUploader({ baseUrl: h.base, token: TOKEN, publicBase: 'https://reels.example.com', fetchImpl: h.fetchImpl });
  assert.equal(await u.put(f, 'reels/k.mp4'), 'https://reels.example.com/v/reels/k.mp4');
  assert.equal(h.env.BUCKET.m.get('reels/k.mp4').bytes.toString(), 'abc');
});

test('merge: a published slot is never rolled back; otherwise the later change wins', () => {
  const pub = { status: 'PUBLISHED', updatedAt: '2026-12-20T00:00:00Z' };
  const stale = { status: 'LEASED', updatedAt: '2026-12-20T05:00:00Z' };
  assert.equal(mergeSlots({ a: stale }, { a: pub }).a.status, 'PUBLISHED');
  assert.equal(mergeSlots({ a: pub }, { a: stale }).a.status, 'PUBLISHED');
  assert.equal(mergeSlots({ a: { status: 'LEASED', updatedAt: '2026-12-20T07:00:00Z' } }, { a: { status: 'PENDING', updatedAt: '2026-12-20T06:00:00Z' } }).a.status, 'LEASED');
  assert.deepEqual(Object.keys(mergeSlots({ a: pub }, { b: pub })).sort(), ['a', 'b']);
});

test('merge: logs union without duplicates, ledger keeps both runners work, performance keeps the fresher measurement', () => {
  const r = { slot_key: 'k', status: 'PUBLISHED', ig_media_id: 'm', runner: 'neo', scheduled_at: '2026-12-20T00:00:00Z' };
  assert.equal(mergeLog([r], [{ ...r }]).length, 1);
  assert.equal(mergeLog([r], [{ ...r, status: 'FAILED' }]).length, 2);
  const led = mergeLedger({ items: [{ slot_key: 'a', updatedAt: '2026-12-20T01:00:00Z', videoUrl: 'u' }] }, { items: [{ slot_key: 'a', updatedAt: '2026-12-20T00:00:00Z' }, { slot_key: 'b', updatedAt: '2026-12-20T00:00:00Z' }] });
  assert.equal(led.items.length, 2); assert.equal(led.items.find(i => i.slot_key === 'a').videoUrl, 'u');
  const perf = mergePerf({ videos: [{ video_id: 'v', metrics: { age_hours: 72 } }] }, { videos: [{ video_id: 'v', metrics: { age_hours: 24 } }] });
  assert.equal(perf.videos[0].metrics.age_hours, 72);
  assert.equal(mergeHeartbeat({ neo: { at: '2026-12-20T02:00:00Z' } }, { neo: { at: '2026-12-20T01:00:00Z' }, github: { at: '2026-12-20T00:00:00Z' } }).neo.at, '2026-12-20T02:00:00Z');
});

test('sync: two runners changing different things at the same time both survive a conflict', async () => {
  const h = hub(); const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-')), dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-'));
  const A = new RemoteSync({ baseUrl: h.base, token: TOKEN, dir: dirA, fetchImpl: h.fetchImpl }), B = new RemoteSync({ baseUrl: h.base, token: TOKEN, dir: dirB, fetchImpl: h.fetchImpl });
  await A.pull(); await B.pull();
  new Store(dirA).upsertSlot('x', { status: 'PUBLISHED' }); new Store(dirB).upsertSlot('y', { status: 'LEASED' });
  await A.push(); await B.push(); // B conflicts, merges, retries
  await A.pull();
  assert.deepEqual(Object.keys(new Store(dirA).slots()).sort(), ['x', 'y']);
  assert.equal(new Store(dirA).getSlot('x').status, 'PUBLISHED');
});

test('alerts: ntfy and json shapes, and a failing endpoint never throws', async () => {
  const seen = [];
  await sendAlerts([{ level: 'urgent', text: 'token dead' }], { url: 'https://ntfy.sh/t', fetchImpl: async (u, i) => { seen.push(i); } });
  assert.equal(seen[0].body, 'token dead'); assert.equal(seen[0].headers.Priority, 'urgent');
  await sendAlerts([{ level: 'warn', text: 'x' }], { url: 'https://hook', kind: 'json', fetchImpl: async (u, i) => { seen.push(i); } });
  assert.match(seen[1].body, /"text"/);
  const r = await sendAlerts([{ level: 'warn', text: 'x' }], { url: 'https://hook', fetchImpl: async () => { throw new Error('down'); } });
  assert.equal(r.sent, 0);
});

// ---------- two runners, one Instagram ----------
const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));
function runnerEnv(h, instagram, runnerId, ledgerItems = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `r-${runnerId}-`));
  const store = new Store(dir);
  for (const i of ledgerItems) store.addLedgerItem(i);
  const publisher = new DryRunPublisher(); publisher.media = instagram.media; publisher.posts = instagram.posts;
  const f = path.join(dir, 'v.mp4'); fs.writeFileSync(f, 'video');
  return { store, dir, publisher, ctx: {
    store, sync: new RemoteSync({ baseUrl: h.base, token: TOKEN, dir, fetchImpl: h.fetchImpl }), lease: new RemoteLease({ baseUrl: h.base, token: TOKEN, fetchImpl: h.fetchImpl }),
    publisher, uploader: new WorkerUploader({ baseUrl: h.base, token: TOKEN, fetchImpl: h.fetchImpl }), cfg, brand, runnerId,
    produce: async () => ({ out: f, durationSec: 15, voice: { engine: 'piper' }, spec: { ok: true, problems: [] } }) } };
}
function planned() {
  const s = daySchedule('2026-12-20', cfg)[0];
  return [{ ...sampleItem, slot_key: s.key, scheduledAt: s.scheduledAt.toISOString(), format: 'fmt', hook_structure: 'hs', params: { variant: 'navy' } }];
}
const T0 = new Date('2026-12-19T20:35:00Z'); // 07:35 Melbourne

test('two runners: the Neo posts, the cloud backup arrives later and does nothing', async () => {
  const h = hub(); const ig = { media: [], posts: [] };
  const neo = runnerEnv(h, ig, 'neo', planned());
  await neo.ctx.sync.push();
  await runTick({ ...neo.ctx, now: () => T0 });
  const gh = runnerEnv(h, ig, 'github');
  await runTick({ ...gh.ctx, now: () => new Date(T0.getTime() + 15 * 60000) });
  assert.equal(ig.posts.length, 1, 'exactly one post');
  assert.equal(gh.store.getSlot('2026-12-20-S1').status, 'PUBLISHED', 'the backup learned it was done');
});

test('two runners: the Neo posts then dies before saving state; the backup finds the live post and does NOT post again', async () => {
  const h = hub(); const ig = { media: [], posts: [] };
  const neo = runnerEnv(h, ig, 'neo', planned());
  await neo.ctx.sync.push();
  // The Neo's publisher posts, then the process "crashes" before any state reaches the hub.
  const items = planned();
  ig.media.push({ id: 'live1', caption: items[0].caption, timestamp: new Date(T0.getTime() + 20000).toISOString() });
  const gh = runnerEnv(h, ig, 'github');
  const r = await runTick({ ...gh.ctx, now: () => new Date(T0.getTime() + 15 * 60000) });
  assert.equal(ig.posts.length, 0, 'no duplicate');
  assert.ok(r.events.some(e => e.outcome === 'PUBLISHED_RECOVERED'));
});

test('a silent peer runner triggers one alert, not one every tick', async () => {
  const h = hub(); const ig = { media: [], posts: [] }; const sent = [];
  const gh = runnerEnv(h, ig, 'github');
  gh.store.writeJson('heartbeat.json', { neo: { at: '2026-12-19T10:00:00Z' } });
  await gh.ctx.sync.push();
  const ctx = { ...gh.ctx, notify: async a => { sent.push(...a); } };
  await runTick({ ...ctx, now: () => T0 });
  await runTick({ ...ctx, now: () => new Date(T0.getTime() + 600000) });
  assert.equal(sent.filter(a => /has not checked in/.test(a.text)).length, 1);
});

test('worker: compare-and-swap and leases still work if the bucket only accepts quoted etags', async () => {
  const env = { BUCKET: new QuotedFakeR2(), WORKER_TOKEN: TOKEN };
  const f = (url, init = {}) => handle(new Request(url, init), env, () => Date.parse('2026-12-20T00:00:00Z'));
  const put = (body, hdr) => f('https://hub.test/state/q.json', { method: 'PUT', headers: { ...auth, ...hdr }, body });
  const c = await put('{"a":1}', { 'if-none-match': '*' }); assert.equal(c.status, 200);
  assert.equal((await put('{"a":0}', { 'if-none-match': '*' })).status, 412);
  const e = c.headers.get('etag');
  const w = await put('{"a":2}', { 'if-match': e }); assert.equal(w.status, 200);
  assert.equal((await put('{"a":3}', { 'if-match': e })).status, 412, 'stale');
  const lease = (id) => f('https://hub.test/lease/k/acquire', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ runnerId: id, ttlSec: 600 }) }).then(r => r.json());
  assert.equal((await lease('neo')).ok, true);
  assert.equal((await lease('neo')).ok, true, 'renewal needs a conditional write');
  assert.equal((await lease('github')).ok, false);
});

test('sync: still works when the network strips the ETag header (real Cloudflare behaviour)', async () => {
  const h = hub();
  const stripping = async (url, init) => { const r = await h.fetchImpl(url, init); const hd = new Headers(r.headers); hd.delete('etag'); return new Response(await r.text(), { status: r.status, headers: hd }); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-'));
  const ledger = items => fs.writeFileSync(path.join(dir, 'content_ledger.json'), JSON.stringify({ items }));
  ledger([{ slot_key: 'a', status: 'planned', scheduledAt: '2026-12-20T00:00:00Z' }]);
  const s = new RemoteSync({ baseUrl: h.base, token: TOKEN, dir, fetchImpl: stripping });
  await s.pull(); await s.push();
  ledger([{ slot_key: 'a', status: 'planned', scheduledAt: '2026-12-20T00:00:00Z' }, { slot_key: 'b', status: 'planned', scheduledAt: '2026-12-20T01:00:00Z' }]);
  const s2 = new RemoteSync({ baseUrl: h.base, token: TOKEN, dir, fetchImpl: stripping });
  await s2.pull(); await s2.push(); // the second write needs a real etag
  const remote = JSON.parse(await (await h.fetchImpl(`${h.base}/state/content_ledger.json`, { headers: auth })).text());
  assert.equal(remote.items.length, 2);
});

test('buildFromEnv works without Instagram credentials (cloud agents) and the stand-in publisher fails loudly', async () => {
  const { buildFromEnv } = await import('../src/runner.js');
  const ctx = await buildFromEnv({ STATE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'st-')) });
  assert.ok(ctx.store && ctx.notify);
  await assert.rejects(async () => ctx.publisher.quota(), /Instagram credentials are not set/);
});
