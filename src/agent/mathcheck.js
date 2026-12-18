import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT } from '../render/engine.js';

/** Runs scripts/mathcheck.py. Returns {ok, results[]}. A missing Python or SymPy counts as NOT verified. */
export function runMathChecks(checks, { python = process.env.PYTHON || 'python3' } = {}) {
  return new Promise(resolve => {
    const p = spawn(python, ['-I', path.join(ROOT, 'scripts/mathcheck.py')], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
    p.on('error', e => resolve({ ok: false, results: [], error: e.message }));
    p.on('close', () => { try { const results = JSON.parse(out); resolve({ ok: results.length > 0 && results.every(r => r.ok), results }); } catch { resolve({ ok: false, results: [], error: err.slice(0, 300) || 'no output' }); } });
    p.stdin.end(JSON.stringify(checks));
  });
}
