import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/core/state.js';
import { Registry } from '../src/learn/registry.js';
import { logAgentRun, agentStatus, chiefBrief, saveChiefReport, readChiefReports } from '../src/agent/chief.js';
import { healthReport } from '../src/agent/health.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const brand = JSON.parse(fs.readFileSync(new URL('../config/brand.json', import.meta.url)));
const NOW = new Date('2026-12-20T00:00:00Z');
const mk = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'ch-')));
const reg = () => new Registry({ seedsPath: new URL('../config/formats.json', import.meta.url).pathname, statePath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rg-')), 'reg.json') });

test('chief: agent run log marks agents ok, late or never ran, and does not look like a dead runner', () => {
  const s = mk();
  logAgentRun(s, 'content', 'ok', 'planned 8', new Date(NOW - 3 * 3600000));
  logAgentRun(s, 'watchdog', 'ok', 'all fine', new Date(NOW - 9 * 3600000));
  logAgentRun(s, 'captions', 'problem', 'rejected 3', new Date(NOW - 1 * 3600000));
  const st = Object.fromEntries(agentStatus(s, NOW).map(a => [a.agent, a.state]));
  assert.equal(st.content, 'ok'); assert.equal(st.watchdog, 'late'); assert.equal(st.captions, 'problem'); assert.equal(st['format-studio'], 'never_ran');
  assert.ok(!healthReport({ store: s, cfg, now: NOW }).findings.some(f => f.code === 'RUNNER_DOWN'), 'agent entries are not runners');
  assert.throws(() => logAgentRun(s, 'bogus', 'ok', 'x'));
});

test('chief: brief turns late agents into issues and suggests a status', () => {
  const s = mk();
  const b = chiefBrief({ store: s, registry: reg(), brand, cfg, now: NOW });
  assert.ok(b.issues.some(i => i.code === 'AGENT_NEVER_RAN'));
  assert.notEqual(b.suggested_status, 'green');
  assert.ok(Array.isArray(b.next_24h) && b.learning && b.delegation);
});

test('chief: report is validated, stored for the Chief of Staff, and notifies only when needed', () => {
  const s = mk();
  const good = { status: 'green', headline: 'All four Reels posted; tomorrow is ready.', posted: '4 of 4', coming_up: 'ready', learning: 'too early to say', actions_taken: [], needs_from_chief_of_staff: [] };
  assert.equal(saveChiefReport(s, { ...good, status: 'blue' }, NOW).ok, false);
  assert.equal(saveChiefReport(s, { ...good, headline: 'x'.repeat(200) }, NOW).ok, false);
  assert.equal(saveChiefReport(s, { ...good, actions_taken: undefined }, NOW).ok, false);
  const r1 = saveChiefReport(s, good, NOW); assert.equal(r1.ok, true); assert.equal(r1.notify, false);
  const r2 = saveChiefReport(s, { ...good, status: 'amber', needs_from_chief_of_staff: ['Instagram token expires in 5 days'] }, new Date(NOW.getTime() + 1000));
  assert.equal(r2.notify, true);
  assert.equal(readChiefReports(s, 5).length, 2);
  assert.equal(readChiefReports(s, 1)[0].status, 'amber');
  for (let i = 0; i < 40; i++) saveChiefReport(s, good, new Date(NOW.getTime() + i * 1000));
  assert.equal(readChiefReports(s, 100).length, 30, 'history capped');
});
