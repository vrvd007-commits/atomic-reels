import fs from 'node:fs';
import path from 'node:path';
import { renderVideo, renderStill, ROOT } from './render/engine.js';
import { synthesize } from './render/voice.js';
import { mixAudio, pickMusic, placeholderMusic } from './render/audio.js';
import { buildCaptionTrack, buildWordTrack, spokenText, planDuration } from './render/captions.js';
import { checkVideoSpec, voiceIsAudible } from './render/check.js';
import { sampleItem } from './samples.js';
import { Registry } from './learn/registry.js';
import { submitCandidate, learningReport } from './learn/lifecycle.js';
import { chooseNext } from './learn/policy.js';
import { qaTemplate } from './render/qa.js';

const load = f => JSON.parse(fs.readFileSync(path.join(ROOT, 'config', f), 'utf8'));
const brand = load('brand.json');
const voiceCfg = load('voice.json');
const slots = load('slots.json');
export const registry = new Registry({ seedsPath: path.join(ROOT, 'config/formats.json'), statePath: path.join(process.env.STATE_DIR || path.join(ROOT, 'data/state'), 'format_registry.json') });

/** Turn a content item into a finished, checked MP4. Returns a report; never silently ships a bad file. */
export async function produce(item, { slot, outDir, skipElevenLabs = false, allowFallbackVoice = false, log = console.log }) {
  fs.mkdirSync(outDir, { recursive: true });
  const cache = path.join(ROOT, 'cache');
  const voice = await synthesize({ script: spokenText(item.script), cfg: voiceCfg, cacheDir: path.join(cache, 'voice'), skipElevenLabs });
  if (voiceCfg.requireElevenLabs && !allowFallbackVoice && voice.engine !== 'elevenlabs') throw new Error(`Voice problem, holding this Reel (not posting with the backup voice): ${voice.notes.filter(n => !/USED_FALLBACK|NO_VOICE/.test(n)).join('; ') || 'ElevenLabs unavailable'}`);
  log(`voice: ${voice.engine}${voice.cached ? ' (cached)' : ''} ${voice.durationSec ? voice.durationSec.toFixed(2) + 's' : ''} ${voice.notes.join('; ')}`);

  const mix = voiceCfg.mix;
  const durationSec = planDuration({ voiceSec: voice.durationSec || 8, leadSec: mix.voiceLeadSec, tailSec: mix.tailSec, range: slot.durationSec });

  let music = pickMusic(path.join(ROOT, 'assets/music'), item.script);
  let usedPlaceholderMusic = false;
  if (!music) {
    music = await placeholderMusic(path.join(cache, 'placeholder-music.wav'), durationSec);
    usedPlaceholderMusic = true;
  }
  const mixed = path.join(outDir, 'mix.m4a');
  await mixAudio({ voicePath: voice.path, musicPath: music, durationSec, outFile: mixed, mix });

  const spokenStart = mix.voiceLeadSec;
  const speechSec = voice.durationSec || Math.max(4, durationSec - mix.tailSec - spokenStart);
  const captions = buildCaptionTrack(spokenText(item.script), { startSec: spokenStart, durationSec: speechSec });
  const words = buildWordTrack(item.script, { words: voice.words, startSec: spokenStart, durationSec: speechSec });
  const data = { ...(item.data || {}), variant: item.params?.variant, hook: item.hook, problemLatex: item.problemLatex, subjectTag: item.subjectTag, steps: item.steps, captions, words, cta: item.cta };
  const out = path.join(outDir, 'reel.mp4');
  await renderVideo({ template: registry.templateFor(item.format), data, durationSec, audioPath: mixed, outPath: out, brand, onProgress: (i, n) => log(`  frame ${i}/${n}`) });

  const spec = await checkVideoSpec(out, { durationSec: slot.durationSec, brand });
  const speech = voice.path ? await voiceIsAudible(voice.path) : false;
  return { out, durationSec, voice, usedPlaceholderMusic, spec, speechAudible: speech };
}

const [, , cmd, ...rest] = process.argv;
if (cmd === 'still') {
  // node src/cli.js still <seconds...>   -> out/still-<t>.png for design review
  const times = rest.map(Number);
  const dur = 16;
  const captions = [{ t0: 0.5, t1: 3, text: 'Differentiate x squared' }, { t0: 3, t1: 6, text: 'times e to the three x.' }];
  for (const t of times) {
    const data = { variant: sampleItem.params.variant, hook: sampleItem.hook, problemLatex: sampleItem.problemLatex, subjectTag: sampleItem.subjectTag, steps: sampleItem.steps, captions, cta: sampleItem.cta };
    const p = await renderStill({ template: sampleItem.format, data, durationSec: dur, t, outPath: path.join(ROOT, 'out', `still-${t}.png`), brand });
    console.log(p);
  }
} else if (cmd === 'register') {
  // node src/cli.js register <id> "<label>" "<element,element>" "<idea>"
  const [id, label, els = '', idea = ''] = rest;
  const f = registry.register({ id, label, template: `generated/${id}`, designElements: els.split(',').map(x => x.trim()).filter(Boolean), idea });
  console.log(JSON.stringify(f, null, 2));
} else if (cmd === 'stills') {
  // node src/cli.js stills <id> [durationSec]  -> out/stills-<id>.png : six frames side by side, to LOOK at
  const f = registry.get(rest[0]);
  const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/render/templates', `${f.template}.sample.json`), 'utf8'));
  const dur = Number(rest[1]) || sample.durations?.[0] || 15;
  const times = [0, 0.18, 0.36, 0.55, 0.78, 0.97].map(x => +(x * dur).toFixed(2));
  const files = [];
  for (const t of times) files.push(await renderStill({ template: f.template, data: sample.data, durationSec: dur, t, outPath: path.join(ROOT, 'out', `stills-${f.id}-${t}.png`), brand }));
  const sheet = path.join(ROOT, 'out', `stills-${f.id}.png`);
  const { execFileSync } = await import('node:child_process');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...files.flatMap(x => ['-i', x]), '-filter_complex', `${files.map((_, i) => `[${i}:v]scale=360:640[s${i}]`).join(';')};${files.map((_, i) => `[s${i}]`).join('')}hstack=inputs=${files.length}`, '-frames:v', '1', sheet]);
  console.log(sheet);
} else if (cmd === 'preview') {
  // node src/cli.js preview <slot_key | designs.json> -> layout check of a real planned Reel, plus six frames to LOOK at
  const dir = process.env.STATE_DIR || path.join(ROOT, 'data/state');
  const ledger = JSON.parse(fs.readFileSync(path.join(dir, 'content_ledger.json'), 'utf8')).items;
  const wanted = rest[0].endsWith('.json') ? JSON.parse(fs.readFileSync(rest[0], 'utf8')) : [{ slot_key: rest[0] }];
  for (const d of wanted) {
    const base = ledger.find(i => i.slot_key === d.slot_key);
    if (!base) { console.log(`${d.slot_key}: no such slot`); process.exitCode = 1; continue; }
    const item = { ...base, format: d.format || base.format, params: { ...(base.params || {}), ...(d.variant ? { variant: d.variant } : {}) } };
    for (const k of ['data', 'problemLatex', 'steps', 'cta']) if (d[k] !== undefined) item[k] = d[k];
    const f = registry.get(item.format);
    const speech = spokenText(item.script), sec = speech.length / 13, dur = Math.max(15, Math.ceil(sec + 3.5));
    const data = { ...(item.data || {}), variant: item.params?.variant, hook: item.hook, problemLatex: item.problemLatex, subjectTag: item.subjectTag, steps: item.steps, captions: buildCaptionTrack(speech, { startSec: 0.4, durationSec: sec }), words: buildWordTrack(item.script, { startSec: 0.4, durationSec: sec }), cta: item.cta };
    const report = await qaTemplate({ template: f.template, data, durationSec: dur, brand, cfg: { sampleCount: 24 } });
    const files = [];
    for (const [n, x] of [0, 0.2, 0.4, 0.6, 0.8, 0.98].entries()) files.push(await renderStill({ template: f.template, data, durationSec: dur, t: +(x * dur).toFixed(2), outPath: path.join(ROOT, 'out', `preview-${d.slot_key}-${n}.png`), brand }));
    const sheet = path.join(ROOT, 'out', `preview-${d.slot_key}.png`);
    const { execFileSync } = await import('node:child_process');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...files.flatMap(x => ['-i', x]), '-filter_complex', `${files.map((_, i) => `[${i}:v]scale=360:640[s${i}]`).join(';')};${files.map((_, i) => `[s${i}]`).join('')}hstack=inputs=${files.length}`, '-frames:v', '1', sheet]);
    console.log(`${d.slot_key}: ${report.ok ? 'layout OK' : 'LAYOUT PROBLEMS ' + JSON.stringify(report.problems)} | look at ${sheet}`);
    if (!report.ok) process.exitCode = 1;
  }
} else if (cmd === 'qa') {
  // node src/cli.js qa <format-id>   -> run the automated gate on a candidate; passing makes it a trial format
  const r = await submitCandidate({ registry, id: rest[0], brand });
  console.log(JSON.stringify(r, null, 2));
  process.exitCode = r.ok ? 0 : 1;
} else if (cmd === 'formats') {
  const records = (JSON.parse(fs.existsSync(path.join(ROOT, 'data/state/performance_memory.json')) ? fs.readFileSync(path.join(ROOT, 'data/state/performance_memory.json'), 'utf8') : '{"videos":[]}')).videos;
  console.log(JSON.stringify(learningReport({ registry, records }), null, 2));
} else if (cmd === 'choose') {
  // node src/cli.js choose standard|experiment
  const records = (JSON.parse(fs.existsSync(path.join(ROOT, 'data/state/performance_memory.json')) ? fs.readFileSync(path.join(ROOT, 'data/state/performance_memory.json'), 'utf8') : '{"videos":[]}')).videos;
  console.log(JSON.stringify(chooseNext({ registry, records, role: rest[0] || 'standard' }), null, 2));
} else if (cmd === 'render-sample') {
  const r = await produce(sampleItem, { slot: slots.slots[0], outDir: path.join(ROOT, 'out/sample') });
  console.log(JSON.stringify(r, null, 2));
} else if (cmd === 'render-item') {
  // node src/cli.js render-item <item.json> [outDir]  -> renders the Reel to look at. Posts nothing.
  const item = JSON.parse(fs.readFileSync(rest[0], 'utf8'));
  const r = await produce(item, { slot: { ...slots.slots[0], durationSec: item.durationRange || slots.slots[0].durationSec }, outDir: path.resolve(rest[1] || path.join(ROOT, 'out/proof')), allowFallbackVoice: true });
  console.log(JSON.stringify(r, null, 2));
}
