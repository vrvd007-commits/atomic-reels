import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/core/state.js';
import { MetaError } from '../src/publish/meta.js';
import { diagnose, classifyError, formatMessage } from '../src/agent/doctor.js';
import { saveResearch } from '../src/agent/research.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/slots.json', import.meta.url)));
const mk = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'doc-')));
const NOW = new Date('2026-12-21T04:00:00Z');

test('MetaError.detail carries code, subcode, type, call and trace for the Doctor', () => {
  const e = new MetaError('API access blocked.', { status: 400, code: 200, subcode: 2207, type: 'OAuthException', call: 'POST /1/media', raw: { error: { fbtrace_id: 'AbC' } } });
  assert.match(e.detail(), /\[HTTP 400 code 200 subcode 2207 type OAuthException call POST \/1\/media trace AbC\]/);
});

test('doctor: classifies the known failures and never guesses at unknown ones', () => {
  assert.equal(classifyError('API access blocked. [HTTP 400 code 200 subcode - type OAuthException call POST /x trace T]').code, 'IG_API_BLOCKED');
  assert.equal(classifyError('Error validating access token [HTTP 400 code 190 subcode 463 type OAuthException call GET /me trace T]').code, 'IG_TOKEN');
  assert.equal(classifyError('rate [HTTP 400 code 4 subcode - type X call GET /x trace T]').code, 'IG_RATE_LIMIT');
  assert.equal(classifyError('container ERROR').code, 'IG_VIDEO_FETCH');
  assert.equal(classifyError('something nobody has seen').code, 'UNKNOWN');
});

test('doctor: a failed slot gives one diagnosis with a fix and a phone message; healthy state gives none', () => {
  const store = mk();
  assert.equal(diagnose({ store, cfg, now: NOW }).diagnoses.filter(d => d.code === 'IG_API_BLOCKED').length, 0);
  for (const k of ['2026-12-21-S1', '2026-12-21-S2']) {
    store.upsertSlot(k, { key: k, status: 'FAILED', scheduledAt: '2026-12-20T20:30:00Z', error: 'API access blocked. [HTTP 400 code 200 subcode - type OAuthException call POST /x trace T]' });
  }
  const r = diagnose({ store, cfg, now: NOW });
  const d = r.diagnoses.find(x => x.code === 'IG_API_BLOCKED');
  assert.deepEqual(d.slots, ['2026-12-21-S1', '2026-12-21-S2']);
  assert.ok(d.fix.length >= 2 && d.phone);
  const msg = formatMessage(d);
  assert.match(msg, /PROBLEM:.*WHY:.*FIX: 1\)/); assert.match(msg, /2026-12-21-S1/);
});

test('research: needs sourced ideas, keeps them in performance memory', () => {
  const store = mk();
  assert.equal(saveResearch(store, { ideas: [{ topic: 'x' }] }).ok, false);
  const idea = (n) => ({ subject: 'methods', topic: `Topic number ${n}`, angle: 'A common mistake shown as a trap and its fix', evidence: 'Examiner report 2024 Q3' });
  const r = saveResearch(store, { summary: 'new ideas', ideas: [idea(1), idea(2), idea(3)] }, NOW);
  assert.equal(r.ok, true);
  assert.equal(store.performance().research.ideas.length, 3);
});
