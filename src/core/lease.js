// Lease lock: only one runner may publish a given slot. Interface is the same for every backend.
//   acquire(key, runnerId, ttlSec) -> { ok: boolean, holder: string, expiresAt: string }
//   release(key, runnerId)         -> void
//   holder(key)                    -> { runnerId, expiresAt } | null
//
// FileLease is used for local tests and dry runs. D1Lease (Cloudflare, shared by both runners)
// talks to the Worker in /cloud and is added with the cloud runner.

import fs from 'node:fs';
import path from 'node:path';

export class FileLease {
  constructor(dir, now = () => new Date()) {
    this.path = path.join(dir, 'leases.json');
    this.now = now;
    fs.mkdirSync(dir, { recursive: true });
  }

  _read() {
    try { return JSON.parse(fs.readFileSync(this.path, 'utf8')); } catch { return {}; }
  }

  _write(d) {
    const tmp = `${this.path}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(d));
    fs.renameSync(tmp, this.path);
  }

  acquire(key, runnerId, ttlSec = 600) {
    const all = this._read();
    const cur = all[key];
    const t = this.now().getTime();
    if (cur && new Date(cur.expiresAt).getTime() > t && cur.runnerId !== runnerId) {
      return { ok: false, holder: cur.runnerId, expiresAt: cur.expiresAt };
    }
    const expiresAt = new Date(t + ttlSec * 1000).toISOString();
    all[key] = { runnerId, expiresAt };
    this._write(all);
    return { ok: true, holder: runnerId, expiresAt };
  }

  release(key, runnerId) {
    const all = this._read();
    if (all[key] && all[key].runnerId === runnerId) { delete all[key]; this._write(all); }
  }

  holder(key) {
    const cur = this._read()[key];
    if (!cur || new Date(cur.expiresAt).getTime() <= this.now().getTime()) return null;
    return cur;
  }
}
