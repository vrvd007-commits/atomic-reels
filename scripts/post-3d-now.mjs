// One-off, asked for by Virren on 28 Dec 2026: render the 3D bridge Reel and post it now, as an extra post.
// It does not touch any scheduled slot. Runs on the GitHub runner, which holds the voice and Instagram keys.
// Safe to run twice: a PUBLISHED key is skipped and Instagram is checked for the caption first.
import path from 'node:path';
import fs from 'node:fs';
import { buildFromEnv } from '../src/runner.js';
import { publishSlot } from '../src/pipeline/publishSlot.js';
import { checkRender } from '../src/agent/checks.js';
import { videoHash } from '../src/core/rules.js';
import { ROOT } from '../src/render/engine.js';

const KEY = '2026-12-28-X3D';
const dry = process.env.DRY_RUN === '1';
const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/render/templates/bridge-3d.sample.json'), 'utf8')).data;
const item = {
  slot_key: KEY, format: 'bridge-3d', hook: 'This bridge is a graph', subject: 'methods', subjectTag: 'VCE Maths Methods',
  script: 'This bridge is a *graph*. The arch is a *parabola*, twenty metres high and one hundred metres wide. Put zero under the middle, and the rule is y equals twenty minus x squared over one hundred and twenty five. Twenty five metres from the centre, the arch is *fifteen metres* up. Get the free weekly study email at atomicacademics dot com dot au slash study.',
  caption: 'This bridge is a graph. Can you find the height 25 m from the centre?\nA 100 m arch, 20 m high, is the parabola y = 20 - x²/125. At x = 25 it is 15 m up.\nGet the free weekly study email: atomicacademics.com.au/study\n#vce #vcemethods #parabola #mathsinreallife',
  cta: { headline: 'Free weekly study email', sub: 'atomicacademics.com.au/study' },
  data: { ...sample, captions: undefined }, params: {}, is_experiment: true,
  hypothesis: 'A 3D real-world scene will hold viewers longer than a flat card.'
};

const ctx = await buildFromEnv();
const { store, sync, lease, publisher, uploader, cfg, runnerId, notify } = ctx;
if (sync) await sync.pull();
if (store.getSlot(KEY)?.status === 'PUBLISHED') { console.log('Already posted.'); process.exit(0); }
const onState = async () => { if (sync) await sync.push(); };
try {
  const slotCfg = cfg.slots.find(s => s.id === 'S4');
  item.video_hash = videoHash(item);
  const out = await ctx.produce(item, { slot: slotCfg, slotKey: KEY });
  if (!out.spec?.ok) throw new Error(`spec check: ${(out.spec?.problems || []).join('; ')}`);
  if (!dry && out.voice?.engine !== 'elevenlabs') throw new Error('the natural voice was not available, so nothing was posted');
  const check = checkRender(await ctx.inspect?.(out.out, { speechFile: out.voice?.path }) ?? {}, { slotCfg, scriptChars: item.script.replace(/\*/g, '').length });
  if (!dry && !check.ok) throw new Error(`render check: ${check.problems.join('; ')}`);
  const videoUrl = await uploader.put(out.out, `reels/${KEY}.mp4`);
  console.log(`rendered ${out.durationSec}s -> ${out.out}`);
  const now = new Date();
  store.upsertSlot(KEY, { key: KEY, status: 'PENDING', scheduledAt: now.toISOString(), error: undefined, updatedAt: now.toISOString() });
  await onState();
  const slot = { key: KEY, date: KEY.slice(0, 10), slotId: 'X3D', scheduledAt: now, experiment: true };
  const r = await publishSlot({ store, lease, publisher, slot, item, videoUrl, runnerId, cfg, onState });
  console.log(`${KEY}: ${r.outcome}${r.error ? ' - ' + r.error : ''}`);
  await notify(r.alerts);
  if (!r.outcome.startsWith('PUBLISHED')) throw new Error(r.error || r.outcome);
  store.addLedgerItem({ ...item, data: sample, scheduledAt: now.toISOString(), status: 'published', videoUrl, durationSec: out.durationSec, voice_engine: out.voice?.engine });
  await onState();
} catch (err) {
  console.error(err);
  await notify([{ level: 'warn', text: `The extra 3D Reel was not posted: ${err.message}` }]);
  process.exitCode = 1;
}
