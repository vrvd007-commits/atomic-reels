// The list of formats the system can use. Seeds come from config/formats.json; everything Claude invents is
// recorded in data/state/format_registry.json. A format is just an id, a template file and some metadata.
import fs from 'node:fs';
import path from 'node:path';

export const STATUSES = ['candidate', 'trial', 'active', 'retired'];
const ID_RE = /^[a-z0-9][a-z0-9-]{2,40}$/;

export class Registry {
  constructor({ seedsPath, statePath }) {
    this.seedsPath = seedsPath; this.statePath = statePath;
  }
  _seeds() { return JSON.parse(fs.readFileSync(this.seedsPath, 'utf8')).formats || []; }
  _state() { try { return JSON.parse(fs.readFileSync(this.statePath, 'utf8')); } catch { return { formats: [] }; } }
  _save(s) {
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    const tmp = this.statePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
    fs.renameSync(tmp, this.statePath);
  }
  list() {
    const st = this._state().formats;
    const byId = new Map(this._seeds().map(f => [f.id, { origin: 'seed', status: 'active', designElements: [], ...f }]));
    for (const f of st) byId.set(f.id, { ...(byId.get(f.id) || {}), ...f });
    return [...byId.values()];
  }
  get(id) { return this.list().find(f => f.id === id); }
  byStatus(...s) { return this.list().filter(f => s.includes(f.status)); }
  templateFor(id) {
    const f = this.get(id);
    if (!f) throw new Error(`Unknown format ${id}`);
    return f.template;
  }

  /** Claude registers a template it has written. It starts as a candidate and cannot be scheduled yet. */
  register({ id, label, template, designElements = [], parent = null, idea = '' }) {
    if (!ID_RE.test(id)) throw new Error(`Bad format id "${id}" (lowercase letters, digits, hyphens)`);
    if (this.get(id)) throw new Error(`Format ${id} already exists`);
    if (!/^generated\/[a-z0-9-]+$/.test(template)) throw new Error('Generated templates live in generated/<id>');
    const s = this._state();
    s.formats.push({ id, label, template, origin: 'generated', status: 'candidate', designElements, parent, idea, createdAt: new Date().toISOString(), history: [] });
    this._save(s);
    return this.get(id);
  }

  setStatus(id, status, reason = '') {
    if (!STATUSES.includes(status)) throw new Error(`Unknown status ${status}`);
    const s = this._state();
    let e = s.formats.find(f => f.id === id);
    if (!e) { // changing a seed: store an override
      if (!this.get(id)) throw new Error(`Unknown format ${id}`);
      e = { id, history: [] }; s.formats.push(e);
    }
    const prev = this.get(id).status;
    e.status = status;
    e.history = [...(e.history || []), { at: new Date().toISOString(), from: prev, to: status, reason }];
    this._save(s);
    return this.get(id);
  }
  setQa(id, qa) {
    const s = this._state();
    const e = s.formats.find(f => f.id === id);
    if (!e) throw new Error(`Unknown generated format ${id}`);
    e.qa = qa; this._save(s);
  }
}
