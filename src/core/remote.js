// Clients for the Cloudflare Worker: shared lease lock, video uploads, and local stand-ins for dry runs.
import fs from 'node:fs';
import path from 'node:path';

async function call(fetchImpl, base, token, method, p, { body, headers = {} } = {}) {
  return fetchImpl(`${base}${p}`, { method, headers: { authorization: `Bearer ${token}`, ...headers }, body });
}

export class RemoteLease {
  constructor({ baseUrl, token, fetchImpl = globalThis.fetch }) { Object.assign(this, { baseUrl, token, fetchImpl }); }
  async acquire(key, runnerId, ttlSec = 600) {
    const r = await call(this.fetchImpl, this.baseUrl, this.token, 'POST', `/lease/${encodeURIComponent(key)}/acquire`, { body: JSON.stringify({ runnerId, ttlSec }), headers: { 'content-type': 'application/json' } });
    if (!r.ok) throw new Error(`lease acquire failed: HTTP ${r.status}`);
    return r.json();
  }
  async release(key, runnerId) {
    await call(this.fetchImpl, this.baseUrl, this.token, 'POST', `/lease/${encodeURIComponent(key)}/release`, { body: JSON.stringify({ runnerId }), headers: { 'content-type': 'application/json' } });
  }
}

export class WorkerUploader {
  constructor({ baseUrl, token, publicBase, fetchImpl = globalThis.fetch }) { Object.assign(this, { baseUrl, token, fetchImpl }); this.publicBase = publicBase || baseUrl; }
  async put(file, key) {
    const r = await call(this.fetchImpl, this.baseUrl, this.token, 'PUT', `/v/${key}`, { body: fs.readFileSync(file) });
    if (!r.ok) throw new Error(`upload failed: HTTP ${r.status}`);
    return `${this.publicBase}/v/${key}`;
  }
}

/** Dry runs: "upload" is a copy into a local folder and the URL is a file path. */
export class LocalUploader {
  constructor(dir) { this.dir = dir; }
  async put(file, key) { const dest = path.join(this.dir, key); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(file, dest); return `file://${dest}`; }
}

/** Dry runs: behaves like the Graph API but posts nothing anywhere. */
export class DryRunPublisher {
  constructor() { this.posts = []; this.media = []; this.n = 0; }
  async quota() { return { usage: 0, total: 100 }; }
  async findPublishedByCaption(caption) { return this.media.find(m => m.caption === caption) || null; }
  async publishReel({ videoUrl, caption, onContainer = async () => {} }) {
    const containerId = `dry-c${++this.n}`; await onContainer(containerId, 0);
    const mediaId = `dry-m${this.n}`; this.posts.push({ videoUrl, caption, mediaId });
    this.media.push({ id: mediaId, caption, timestamp: new Date().toISOString() });
    return { mediaId, containerId, attempts: 1 };
  }
  async call() { return { data: [{ values: [{ value: 0 }] }] }; }
}
