import fs from 'node:fs';
import path from 'node:path';

// Slot lifecycle. FAILED, MISSED and PUBLISHED are terminal: a failed slot never blocks the pipeline.
export const STATES = ['PENDING', 'LEASED', 'CONTAINER_CREATED', 'PUBLISHED', 'FAILED', 'MISSED'];
export const TRANSITIONS = {
  PENDING: ['LEASED', 'MISSED', 'FAILED'],
  LEASED: ['CONTAINER_CREATED', 'PENDING', 'FAILED', 'MISSED'],      // PENDING = lease expired / released
  CONTAINER_CREATED: ['PUBLISHED', 'FAILED', 'LEASED'],               // LEASED = recovery by another runner
  PUBLISHED: [],
  FAILED: [],
  MISSED: []
};

const LOG_COLUMNS = [
  'slot_key', 'date', 'slot_id', 'status', 'runner', 'scheduled_at', 'published_at',
  'format', 'hook_structure', 'video_hash', 'video_id', 'container_id', 'ig_media_id', 'is_experiment',
  'experiment_id', 'hypothesis', 'visual_variant', 'voice_engine', 'recovered', 'error'
];

function csvCell(v) {
  if (v === undefined || v === null) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }

  file(name) { return path.join(this.dir, name); }

  readJson(name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(this.file(name), 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return fallback;
      throw e;
    }
  }

  // Atomic write: a crash mid-write can never leave a half-written state file.
  writeJson(name, data) {
    const target = this.file(name);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, target);
  }

  // ---- slots ----
  slots() { return this.readJson('slots.json', {}); }
  getSlot(key) { return this.slots()[key] || null; }

  upsertSlot(key, patch) {
    const all = this.slots();
    all[key] = { ...(all[key] || { key, status: 'PENDING' }), ...patch, updatedAt: patch.updatedAt || new Date().toISOString() };
    this.writeJson('slots.json', all);
    return all[key];
  }

  transition(key, to, patch = {}) {
    const slot = this.getSlot(key);
    if (!slot) throw new Error(`Unknown slot ${key}`);
    if (!STATES.includes(to)) throw new Error(`Unknown state ${to}`);
    if (!TRANSITIONS[slot.status].includes(to)) {
      throw new Error(`Illegal transition ${slot.status} -> ${to} for ${key}`);
    }
    return this.upsertSlot(key, { ...patch, status: to, updatedAt: new Date().toISOString() });
  }

  // ---- ledger and performance memory ----
  ledger() { return this.readJson('content_ledger.json', { items: [] }); }
  addLedgerItem(item) {
    const l = this.ledger();
    l.items.push({ updatedAt: new Date().toISOString(), ...item });
    this.writeJson('content_ledger.json', l);
  }

  updateLedgerItem(slotKey, patch) {
    const l = this.ledger();
    const i = l.items.findIndex(x => x.slot_key === slotKey);
    if (i < 0) return null;
    l.items[i] = { ...l.items[i], ...patch, updatedAt: new Date().toISOString() };
    this.writeJson('content_ledger.json', l);
    return l.items[i];
  }

  /** Replaces a slot's whole item (no leftovers from the old script). Used when a slot is swapped to a fallback Reel. */
  replaceLedgerItem(slotKey, item) {
    const l = this.ledger();
    const i = l.items.findIndex(x => x.slot_key === slotKey);
    const next = { ...item, slot_key: slotKey, updatedAt: new Date().toISOString() };
    if (i < 0) l.items.push(next); else l.items[i] = next;
    this.writeJson('content_ledger.json', l);
    return next;
  }

  performance() { return this.readJson('performance_memory.json', { videos: [], formatStats: {}, hookStats: {}, notes: [] }); }
  savePerformance(p) { this.writeJson('performance_memory.json', p); }

  // ---- publish log (csv + json, kept in step) ----
  /** Rewrite the CSV from the JSON log (after a merge from the other runner). */
  rebuildPublishCsv() {
    const rows = this.readJson('publish_log.json', []);
    fs.writeFileSync(this.file('publish_log.csv'), [LOG_COLUMNS.join(','), ...rows.map(r => LOG_COLUMNS.map(c => csvCell(r[c])).join(','))].join('\n') + '\n');
  }

  appendPublishLog(entry) {
    const row = { ...entry };
    const csvPath = this.file('publish_log.csv');
    if (!fs.existsSync(csvPath)) fs.writeFileSync(csvPath, LOG_COLUMNS.join(',') + '\n');
    fs.appendFileSync(csvPath, LOG_COLUMNS.map(c => csvCell(row[c])).join(',') + '\n');
    const json = this.readJson('publish_log.json', []);
    json.push(row);
    this.writeJson('publish_log.json', json);
    return row;
  }
}

export { LOG_COLUMNS };
