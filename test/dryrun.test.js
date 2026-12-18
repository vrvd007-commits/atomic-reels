// Two-day simulated run: fake clock, in-memory hub, two runners, a dry-run Instagram, ONE real render per runner pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handle } from '../cloud/worker/index.js';
import { RemoteSync } from '../src/core/sync.js';
import { RemoteLease, WorkerUploader, DryRunPublisher } from '../src/core/remote.js';
import { runTick } from '../src/runner.js';
import { Store } from '../src/core/state.js';
import { daySchedule } from '../src/core/time.js';
import { sampleItem } from '../src/samples.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));
class R2 { constructor(){this.m=new Map();this.n=0}
  async head(k){const o=this.m.get(k);return o?{etag:o.etag,size:o.bytes.length}:null}
  async get(k,opts){const o=this.m.get(k);if(!o)return null;const b=opts?.range?o.bytes.subarray(opts.range.offset,opts.range.offset+opts.range.length):o.bytes;return{etag:o.etag,body:b,text:async()=>Buffer.from(b).toString()}}
  async put(k,v,opts){const cur=this.m.get(k),c=opts?.onlyIf;if(c?.etagMatches&&(!cur||cur.etag!==c.etagMatches))return null;if(c?.etagDoesNotMatch==='*'&&cur)return null;const bytes=Buffer.from(typeof v==='string'?v:new Uint8Array(v));const etag='e'+(++this.n);this.m.set(k,{bytes,etag});return{etag}} }

test('48-hour simulated run: 8 posts, no duplicates, no gaps, even with the Neo vanishing for a day', async () => {
  const clock = { t: Date.parse('2026-12-19T19:00:00Z') }; // 06:00 Melbourne on the 20th
  const env = { BUCKET: new R2(), WORKER_TOKEN: 't' };
  const fetchImpl = async (u, i = {}) => handle(new Request(u, i), env, () => clock.t);
  const ig = new DryRunPublisher();
  const mk = id => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `dry-${id}-`)); const store = new Store(dir);
    const f = path.join(dir, 'v.mp4'); fs.writeFileSync(f, 'v'); let renders = 0;
    return { dir, store, count: () => renders, ctx: { store, runnerId: id, cfg, brand, publisher: ig,
      sync: new RemoteSync({ baseUrl: 'https://h', token: 't', dir, fetchImpl }),
      lease: new RemoteLease({ baseUrl: 'https://h', token: 't', fetchImpl }),
      uploader: new WorkerUploader({ baseUrl: 'https://h', token: 't', fetchImpl }),
      produce: async () => { renders++; return { out: f, durationSec: 15, voice: { engine: 'piper' }, spec: { ok: true, problems: [] } }; } } };
  };
  const neo = mk('neo'), gh = mk('github');
  // The Content agent plans two days of posts: 4 per day, every one distinct.
  const planned = [];
  for (const day of ['2026-12-20', '2026-12-21']) daySchedule(day, cfg).forEach((s, i) => {
    const n = planned.length;
    const exp = s.slotId === 'S4' ? { is_experiment: true, experiment_id: `Methods-2021-Q${n}-trap-AI-${n}`, hypothesis: 'A countdown beats a solve', visual_variant: `exp${n}` } : {};
    planned.push({ ...sampleItem, ...exp, slot_key: s.key, scheduledAt: s.scheduledAt.toISOString(),
      format: `fmt-${i}`, hook_structure: `hs-${n}`, hook: `Hook number ${n} for the exam`, script: `Script ${n}. ${sampleItem.script}`,
      caption: sampleItem.caption.replace('Differentiating x² e³ˣ?', `Question ${n}: differentiating x² e³ˣ?`), params: { variant: `v${n}` } });
  });
  planned.forEach(i => neo.store.addLedgerItem(i)); await neo.ctx.sync.push();

  const step = async (r, minutes = 5) => { clock.t += minutes * 60000; const o = await runTick({ ...r.ctx, now: () => new Date(clock.t) }); if (process.env.DBG && o.alerts.length) console.log(new Date(clock.t).toISOString(), o.alerts.map(a => a.text)); return o; };
  // Day 1: both alive. Neo ticks every 5 min, GitHub every 10.
  for (let m = 0; m < 24 * 60; m += 5) { await step(neo); if (m % 10 === 0) await step(gh, 0); }
  assert.equal(ig.posts.length, 4, 'day 1: four posts');
  // Day 2: the Neo is off all day. GitHub carries on alone.
  for (let m = 0; m < 24 * 60; m += 10) await step(gh, 10);
  assert.equal(ig.posts.length, 8, 'day 2: four more, from the backup alone');
  assert.equal(new Set(ig.posts.map(p => p.caption)).size, 8, 'no duplicate post');
  const slots = gh.store.slots();
  assert.equal(Object.values(slots).filter(s => s.status === 'PUBLISHED').length, 8);
  assert.equal(Object.values(slots).filter(s => ['FAILED', 'MISSED'].includes(s.status)).length, 0);
});
