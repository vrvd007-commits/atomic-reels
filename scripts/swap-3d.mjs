// One-off, asked for by Virren on 28 Dec 2026: replace the 29 Dec 19:30 Reel with the 3D reaction scene.
// Renders and uploads first; the old Reel stays in place if anything fails. Posting is left to the normal runners.
import path from 'node:path';
import fs from 'node:fs';
import { buildFromEnv } from '../src/runner.js';
import { checkRender, checkScript } from '../src/agent/checks.js';
import { validateItem, videoHash } from '../src/core/rules.js';
import { daySchedule } from '../src/core/time.js';
import { ROOT } from '../src/render/engine.js';

const KEY = '2026-12-29-S4';
const dry = process.env.DRY_RUN === '1';
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/render/templates/reaction-3d.sample.json'), 'utf8')).data;
delete data.captions;
const ctx = await buildFromEnv();
const { store, sync, cfg, brand, uploader, notify } = ctx;
if (sync) await sync.pull();
const slot = daySchedule(KEY.slice(0, 10), cfg).find(s => s.slotId === 'S4');
const old = store.ledger().items.find(i => i.slot_key === KEY);
const status = store.getSlot(KEY)?.status;
if (old?.format === 'reaction-3d' || (status && status !== 'PENDING')) { console.log(`Nothing to do (${old?.format}, ${status}).`); process.exit(0); }

const item = {
  slot_key: KEY, scheduledAt: slot.scheduledAt.toISOString(), format: 'reaction-3d', subject: 'chemistry', subjectTag: 'VCE Chemistry',
  hook: 'Where does the gas go?', hook_structure: 'question',
  script: 'Where does the *gas* come from? Four point two grams of baking soda is zero point zero five *moles*. Each mole gives one mole of carbon dioxide, so at SLC you get *one point two four litres*. Get the free weekly newsletter at atomicacademics.com.au/study.',
  caption: 'How much gas does 4.20 g of baking soda make with vinegar?\nMoles first, then multiply by 24.8 L/mol at SLC: 1.24 L of CO2.\nGet the free weekly newsletter: atomicacademics.com.au/study\n#vce #vcechemistry #moles #sciencereels',
  cta: { headline: 'Free weekly study email', sub: 'atomicacademics.com.au/study' }, data, params: {},
  is_experiment: true, visual_variant: 'reaction-3d', experiment_id: 'chemistry-2026-12-29-reaction-3d-AI-29',
  hypothesis: 'A 3D real-world scene will hold viewers longer than a flat card.'
};
try {
  const slotCfg = cfg.slots.find(s => s.id === 'S4');
  const problems = [...validateItem(item, { ...slot, experiment: true }, brand).problems, ...checkScript(item, slotCfg, brand).problems];
  if (problems.length) throw new Error(problems.join('; '));
  item.video_hash = videoHash(item);
  const out = await ctx.produce(item, { slot: slotCfg, slotKey: KEY });
  if (!out.spec?.ok) throw new Error(`spec check: ${(out.spec?.problems || []).join('; ')}`);
  if (!dry) {
    if (out.voice?.engine !== 'elevenlabs') throw new Error('the natural voice was not available');
    const c = checkRender(await ctx.inspect(out.out, { speechFile: out.voice.path }), { slotCfg, scriptChars: item.script.replace(/\*/g, '').length });
    if (!c.ok) throw new Error(c.problems.join('; '));
  }
  const videoUrl = await uploader.put(out.out, `reels/${KEY}-3d.mp4`);
  if (sync) await sync.pull();
  if ((store.getSlot(KEY)?.status || 'PENDING') !== 'PENDING') throw new Error('the slot started posting while rendering');
  const patch = { ...item, status: 'rendered', videoUrl, durationSec: out.durationSec, voice_engine: out.voice?.engine, renderedAt: new Date().toISOString(), render_checked: !dry, caption_final: false, reviews: {}, blockedReason: null };
  if (old) store.updateLedgerItem(KEY, patch); else store.addLedgerItem(patch);
  if (sync) await sync.push();
  console.log(`${KEY} is now the 3D reaction Reel (${out.durationSec}s).`);
} catch (err) {
  console.error(err);
  await notify([{ level: 'warn', text: `Tomorrow's 7:30pm Reel was not swapped to 3D, the old one stays: ${err.message}` }]);
  process.exitCode = 1;
}
