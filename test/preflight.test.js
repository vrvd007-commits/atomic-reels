import test from 'node:test';
import assert from 'node:assert/strict';
import { preflight } from '../src/preflight.js';
import { handle } from '../cloud/worker/index.js';
import { ROOT } from '../src/render/engine.js';

class R2 { constructor(){this.m=new Map();this.n=0}
  async head(k){const o=this.m.get(k);return o?{etag:o.etag,size:o.bytes.length}:null}
  async get(k){const o=this.m.get(k);return o?{etag:o.etag,body:o.bytes,text:async()=>o.bytes.toString()}:null}
  async put(k,v,opts){const cur=this.m.get(k),c=opts?.onlyIf;if(c?.etagMatches&&(!cur||cur.etag!==c.etagMatches))return null;if(c?.etagDoesNotMatch==='*'&&cur)return null;const e='e'+(++this.n);this.m.set(k,{bytes:Buffer.from(typeof v==='string'?v:new Uint8Array(v)),etag:e});return{etag:e}} }
const worker = () => { const env = { BUCKET: new R2(), WORKER_TOKEN: 'tok' }; return (u, i = {}) => handle(new Request(u, i), env); };
const json = (b, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => b, headers: new Headers() });
const get = (r, n) => r.filter(x => x.name === n);
const execOk = () => '';

test('preflight: a healthy setup passes everything that matters', async () => {
  const w = worker();
  const fetchImpl = async (u, i) => {
    const s = String(u);
    if (s.startsWith('https://hub.test')) return w(s, i);
    if (s.includes('content_publishing_limit')) return json({ data: [{ quota_usage: 2, config: { quota_total: 100 } }] });
    if (s.includes('graph.facebook.com')) return json({ username: 'atomicacademics', account_type: 'BUSINESS', media_count: 5 });
    if (s.includes('elevenlabs')) return json({ tier: 'starter', character_limit: 30000, character_count: 100 });
    throw new Error('unexpected ' + s);
  };
  const r = await preflight({ root: ROOT, fetchImpl, exec: execOk, env: { WORKER_URL: 'https://hub.test', WORKER_TOKEN: 'tok', META_ACCESS_TOKEN: 'x', IG_USER_ID: '1', ELEVENLABS_API_KEY: 'k', ALERT_URL: 'https://ntfy.sh/x', CHROME_PATH: process.execPath } });
  assert.deepEqual(r.filter(x => x.level === 'FAIL'), []);
  assert.equal(get(r, 'worker auth')[0].level, 'PASS'); assert.equal(get(r, 'public video url')[0].level, 'PASS');
  assert.match(get(r, 'instagram account')[0].msg, /@atomicacademics/);
});

test('preflight: bad token, wrong account and low credits are each called out, with no secrets printed', async () => {
  const fetchImpl = async (u) => {
    const s = String(u);
    if (s.includes('content_publishing_limit')) return json({ error: { message: 'Invalid OAuth access token', code: 190 } }, false);
    if (s.includes('graph.facebook.com')) return json({ error: { message: 'Error validating access token: Session has expired', code: 190 } }, false);
    if (s.includes('elevenlabs')) return json({ tier: 'free', character_limit: 10000, character_count: 9900 });
    throw new Error('x');
  };
  const secret = 'SUPERSECRETTOKEN';
  const r = await preflight({ root: ROOT, fetchImpl, exec: execOk, env: { WORKER_URL: 'https://down.test', WORKER_TOKEN: secret, META_ACCESS_TOKEN: secret, IG_USER_ID: '1', ELEVENLABS_API_KEY: secret, CHROME_PATH: process.execPath } });
  assert.equal(get(r, 'instagram account')[0].level, 'FAIL'); assert.match(get(r, 'instagram account')[0].msg, /expired/);
  assert.equal(get(r, 'elevenlabs')[0].level, 'WARN');
  assert.equal(get(r, 'worker')[0].level, 'FAIL');
  assert.ok(!JSON.stringify(r).includes(secret));
});

test('preflight: a Worker that accepts a wrong token is a failure', async () => {
  const fetchImpl = async (u, i) => String(u).includes('hub.test') ? { ok: true, status: 200, headers: new Headers({ 'content-type': 'video/mp4' }), json: async () => ({}) } : json({});
  const r = await preflight({ root: ROOT, fetchImpl, exec: execOk, env: { WORKER_URL: 'https://hub.test', WORKER_TOKEN: 'tok', CHROME_PATH: process.execPath } });
  assert.equal(get(r, 'worker auth')[0].level, 'FAIL');
});
