import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/core/state.js';
import { saveResearch, readResearch } from '../src/agent/research.js';
import { MERGES } from '../src/core/sync.js';

const ideas = word => ({ ideas: [1, 2, 3].map(n => ({ subject: 'methods', topic: `${word} topic ${n}`, angle: `${word} angle long enough ${n}`, evidence: 'source' })) });

test('research: a newer brief is never replaced by a stale copy, and old perf memory cannot hide it', () => {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'research-')));
  store.savePerformance({ videos: [], notes: [], research: { at: '2026-12-20T00:00:00Z', ideas: [] } });
  assert.equal(readResearch(store).at, '2026-12-20T00:00:00Z'); // before the first new save
  saveResearch(store, ideas('fresh'), new Date('2027-01-01T00:00:00Z'));
  assert.match(readResearch(store).ideas[0].topic, /^fresh/);
  const fresh = store.readJson('research.json'), stale = { at: '2026-12-20T00:00:00Z' };
  assert.equal(MERGES['research.json'](stale, fresh), fresh);
  assert.equal(MERGES['research.json'](fresh, stale), fresh);
  assert.equal(MERGES['research.json'](undefined, fresh), fresh);
});
