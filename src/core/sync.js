// Keeps the state files of the Neo and the GitHub runner in step through the Worker (R2 compare-and-swap).
// Each file has a merge function, so when both runners changed something the result keeps both changes.
import fs from 'node:fs';
import path from 'node:path';

const rank = s => (s === 'PUBLISHED' ? 3 : ['FAILED', 'MISSED'].includes(s) ? 2 : 1);
const later = (a, b) => (new Date(a?.updatedAt || 0) >= new Date(b?.updatedAt || 0) ? a : b);

export function mergeSlots(local = {}, remote = {}) {
  const out = {};
  for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const a = local[k], b = remote[k];
    if (!a || !b) { out[k] = a || b; continue; }
    // A published slot is never rolled back, whatever the clocks say.
    out[k] = rank(a.status) !== rank(b.status) && (a.status === 'PUBLISHED' || b.status === 'PUBLISHED') ? (a.status === 'PUBLISHED' ? a : b) : later(a, b);
  }
  return out;
}
export function mergeLog(local = [], remote = []) {
  const key = r => `${r.slot_key}|${r.status}|${r.ig_media_id || ''}|${r.error || ''}|${r.runner || ''}`;
  const m = new Map(); for (const r of [...remote, ...local]) m.set(key(r), r);
  return [...m.values()].sort((x, y) => String(x.scheduled_at || x.published_at || '').localeCompare(String(y.scheduled_at || y.published_at || '')));
}
export function mergeLedger(local = { items: [] }, remote = { items: [] }) {
  const m = new Map();
  for (const i of [...remote.items, ...local.items]) m.set(i.slot_key, m.has(i.slot_key) ? later(m.get(i.slot_key), i) : i);
  return { items: [...m.values()].sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt))) };
}
export function mergePerf(local = { videos: [] }, remote = { videos: [] }) {
  const m = new Map();
  for (const v of [...remote.videos, ...local.videos]) { const o = m.get(v.video_id); m.set(v.video_id, !o || (v.metrics?.age_hours ?? -1) >= (o.metrics?.age_hours ?? -1) ? v : o); }
  const notes = [...new Set([...(remote.notes || []), ...(local.notes || [])])].slice(-80);
  return { ...remote, ...local, videos: [...m.values()], notes };
}
export function mergeRegistry(local = { formats: [] }, remote = { formats: [] }) {
  const m = new Map();
  for (const f of [...remote.formats, ...local.formats]) { const o = m.get(f.id); m.set(f.id, !o || (f.history?.length || 0) >= (o.history?.length || 0) ? f : o); }
  return { formats: [...m.values()] };
}
export function mergeHeartbeat(local = {}, remote = {}) {
  const out = { ...remote };
  for (const [k, v] of Object.entries(local)) if (!out[k] || new Date(v.at) > new Date(out[k].at)) out[k] = v;
  return out;
}

export function mergeResearch(local = {}, remote = {}) {
  return String(local.at || '') > String(remote.at || '') ? local : remote;
}

export const MERGES = {
  'research.json': mergeResearch,
  'slots.json': mergeSlots, 'publish_log.json': mergeLog, 'content_ledger.json': mergeLedger,
  'performance_memory.json': mergePerf, 'format_registry.json': mergeRegistry, 'heartbeat.json': mergeHeartbeat
};

const bareEtag = v => (v ? v.trim().replace(/^W\//, '').replace(/^"(.*)"$/, '$1') : v);

export class RemoteSync {
  constructor({ baseUrl, token, dir, fetchImpl = globalThis.fetch, maxAttempts = 6 }) {
    Object.assign(this, { baseUrl, token, dir, fetchImpl, maxAttempts }); this.etags = {};
  }
  _p(name) { return path.join(this.dir, name); }
  _local(name) { try { return JSON.parse(fs.readFileSync(this._p(name), 'utf8')); } catch { return undefined; } }
  _write(name, data) { fs.mkdirSync(this.dir, { recursive: true }); const t = `${this._p(name)}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(data, null, 2)); fs.renameSync(t, this._p(name)); }
  async _get(name) {
    const r = await this.fetchImpl(`${this.baseUrl}/state/${name}`, { headers: { authorization: `Bearer ${this.token}` } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`state read ${name}: HTTP ${r.status}`);
    return { data: JSON.parse(await r.text()), etag: r.headers.get('x-state-etag') || r.headers.get('etag') }; // the network can strip ETag; x-state-etag is ours
  }
  /** Bring the other runner's changes in. */
  async pull() {
    for (const [name, merge] of Object.entries(MERGES)) {
      const remote = await this._get(name);
      if (!remote) { delete this.etags[name]; continue; }
      this.etags[name] = bareEtag(remote.etag);
      this._write(name, merge(this._local(name), remote.data));
    }
  }
  /** Send our changes out. On a conflict, merge with what is there now and try again. */
  async push() {
    for (const [name, merge] of Object.entries(MERGES)) {
      for (let attempt = 0; ; attempt++) {
        const local = this._local(name);
        if (local === undefined) break;
        const headers = { authorization: `Bearer ${this.token}`, 'content-type': 'application/json', ...(this.etags[name] ? { 'if-match': this.etags[name] } : { 'if-none-match': '*' }) };
        const r = await this.fetchImpl(`${this.baseUrl}/state/${name}`, { method: 'PUT', headers, body: JSON.stringify(local) });
        if (r.ok) { this.etags[name] = bareEtag(r.headers.get('x-state-etag') || r.headers.get('etag')); break; }
        if (r.status !== 412) throw new Error(`state write ${name}: HTTP ${r.status}`);
        if (attempt >= this.maxAttempts) throw new Error(`state write ${name}: still conflicting after ${attempt} merges`);
        const remote = await this._get(name);
        if (remote) { this.etags[name] = bareEtag(remote.etag); this._write(name, merge(local, remote.data)); } else delete this.etags[name];
      }
    }
  }
}
