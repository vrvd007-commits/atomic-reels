// The one entry point both runners use:  node src/runner.js tick | insights
// Configuration comes from environment variables (GitHub secrets, or the Mac Keychain loaded by the launchd wrapper):
//   RUNNER_ID=neo|github     WORKER_URL, WORKER_TOKEN, PUBLIC_VIDEO_BASE (optional custom domain)
//   META_ACCESS_TOKEN, IG_USER_ID, META_API_VERSION      ELEVENLABS_API_KEY
//   ALERT_URL, ALERT_KIND=ntfy|json      DRY_RUN=1 (posts nothing, uploads nowhere)      STATE_DIR
import './core/proxy.js';
import fs from 'node:fs';
import path from 'node:path';
import { Store } from './core/state.js';
import { FileLease } from './core/lease.js';
import { RemoteSync } from './core/sync.js';
import { RemoteLease, WorkerUploader, LocalUploader, DryRunPublisher } from './core/remote.js';
import { sendAlerts } from './core/alerts.js';
import { MetaPublisher } from './publish/meta.js';
import { InsightsCollector, collectAll } from './publish/insights.js';
import { tick } from './pipeline/tick.js';
import { autoDesignDue } from './agent/design.js';
import { inspectRender } from './render/check.js';

const PEER_STALE_MIN = 60, PEER_ALERT_EVERY_H = 6;

export async function runTick({ store, sync, lease, publisher, produce, uploader, cfg, brand, runnerId, registry = null, inspect = null, now = () => new Date(), notify = async () => {} }) {
  if (sync) { await sync.pull(); store.rebuildPublishCsv(); }
  // Design fallback: a script the Design agent has not dressed yet is designed by plain code so the feed never goes empty.
  const designer = registry ? t => autoDesignDue({ store, registry, cfg, brand, now: t }) : null;
  const onState = async () => { if (sync) await sync.push(); };
  const res = await tick({ store, lease, publisher, produce, uploader, cfg, brand, runnerId, now, onState, designer, inspect, registry });

  const t = now();
  const hb = store.readJson('heartbeat.json', {});
  hb[runnerId] = { at: t.toISOString() };
  // If the other runner has gone quiet, say so (at most every few hours).
  for (const [peer, v] of Object.entries(hb)) {
    if (peer === runnerId || peer.startsWith('_')) continue;
    const quietMin = (t - new Date(v.at)) / 60000;
    const last = hb._peerAlert?.at ? (t - new Date(hb._peerAlert.at)) / 3600000 : Infinity;
    if (quietMin > PEER_STALE_MIN && last > PEER_ALERT_EVERY_H) {
      res.alerts.push({ level: 'warn', text: `The ${peer} runner has not checked in for ${Math.round(quietMin)} minutes. The ${runnerId} runner is covering.` });
      hb._peerAlert = { at: t.toISOString() };
    }
  }
  store.writeJson('heartbeat.json', hb);
  store.rebuildPublishCsv();
  if (sync) await sync.push();
  // The same alert text is sent at most once every 3 hours, so a stuck Reel does not buzz your phone every 5 minutes.
  const seen = hb._alertSeen || {}; const fresh = [];
  for (const a of res.alerts) { const last = seen[a.text] ? (t - new Date(seen[a.text])) / 3600000 : Infinity; if (last > 3) { fresh.push(a); seen[a.text] = t.toISOString(); } }
  for (const k of Object.keys(seen)) if ((t - new Date(seen[k])) / 3600000 > 24) delete seen[k];
  hb._alertSeen = seen; store.writeJson('heartbeat.json', hb);
  await notify(fresh);
  return res;
}

export async function runInsights({ store, sync, publisher, registry, cfg, now = () => new Date(), notify = async () => {} }) {
  if (sync) await sync.pull();
  const r = await collectAll({ store, collector: new InsightsCollector({ publisher }), registry, cfg, now: now() });
  if (sync) await sync.push();
  const alerts = r.changes.map(c => ({ level: 'info', text: `Format ${c.id} is now ${c.status}: ${c.reason}` }));
  await notify(alerts.filter(a => a.level !== 'info')); // format changes are logged, not pushed to your phone
  return r;
}

export async function buildFromEnv(env = process.env, fetchImpl = globalThis.fetch) {
  const { ROOT } = await import('./render/engine.js');
  const cli = await import('./cli.js');
  const load = f => JSON.parse(fs.readFileSync(path.join(ROOT, 'config', f), 'utf8'));
  const cfg = load('slots.json'), brand = load('brand.json');
  const dir = env.STATE_DIR || path.join(ROOT, 'data/state');
  const store = new Store(dir);
  const dry = env.DRY_RUN === '1';
  const runnerId = env.RUNNER_ID || 'neo';
  const remote = env.WORKER_URL && env.WORKER_TOKEN;
  const sync = remote ? new RemoteSync({ baseUrl: env.WORKER_URL, token: env.WORKER_TOKEN, dir, fetchImpl }) : null;
  const lease = remote ? new RemoteLease({ baseUrl: env.WORKER_URL, token: env.WORKER_TOKEN, fetchImpl }) : new FileLease(dir);
  const uploader = dry || !remote ? new LocalUploader(path.join(ROOT, 'out/uploads')) : new WorkerUploader({ baseUrl: env.WORKER_URL, token: env.WORKER_TOKEN, publicBase: env.PUBLIC_VIDEO_BASE, fetchImpl });
  // The cloud agents (content, captions, watchdog...) have no Instagram token on purpose. They only read and write shared state,
  // so build a stand-in that fails loudly if anything tries to post or read Instagram from there.
  const noIg = !env.IG_USER_ID || !env.META_ACCESS_TOKEN;
  const noPublisher = () => new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : () => { throw new Error(`Instagram credentials are not set in this environment (tried ${String(k)})`); }) });
  const publisher = dry ? new DryRunPublisher() : noIg ? noPublisher() : new MetaPublisher({ isAiGenerated: cfg.aiLabel !== false, igUserId: env.IG_USER_ID, token: env.META_ACCESS_TOKEN, apiVersion: env.META_API_VERSION || 'v26.0', retryCfg: cfg.retry });
  const produce = (item, { slot, slotKey }) => cli.produce(item, { slot, outDir: path.join(ROOT, 'out', slotKey), log: () => {} });
  const notify = alerts => sendAlerts(alerts, { url: env.ALERT_URL, kind: env.ALERT_KIND || 'ntfy', fetchImpl });
  return { store, sync, lease, uploader, publisher, produce, notify, cfg, brand, runnerId, registry: cli.registry, inspect: dry ? null : inspectRender };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const mode = process.argv[2];
  const ctx = await buildFromEnv();
  try {
    const r = mode === 'insights' ? await runInsights(ctx) : await runTick(ctx);
    console.log(JSON.stringify(r.events || r, null, 1));
  } catch (err) {
    await ctx.notify([{ level: 'urgent', text: `${ctx.runnerId} runner crashed: ${err.message}` }]);
    console.error(err); process.exitCode = 1;
  }
}
