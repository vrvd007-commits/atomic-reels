import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function findChrome(env = process.env) {
  const candidates = [
    env.CHROME_PATH,
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium'
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  try {
    const p = chromium.executablePath();
    if (p && fs.existsSync(p)) return p;
  } catch { /* none installed */ }
  throw new Error('No Chrome or Chromium found. Set CHROME_PATH, or run: npx playwright-core install chromium');
}

/** 3D templates (ids ending -3d) need WebGL: the Mac's GPU, or software drawing on a machine without one. */
export function gpuArgs(template, platform = process.platform) {
  if (!String(template).endsWith('-3d')) return ['--disable-gpu'];
  return platform === 'darwin' ? ['--use-angle=metal', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
}

/** @font-face rules pointing at the fonts shipped in assets/fonts, so every machine renders identically. */
export function fontCss(brand) {
  const rules = [];
  for (const f of Object.values(brand.fonts)) {
    for (const [weight, file] of Object.entries(f.files)) {
      const url = pathToFileURL(path.join(ROOT, 'assets/fonts', file)).href;
      rules.push(`@font-face{font-family:'${f.family}';font-weight:${weight};font-style:normal;src:url('${url}') format('woff2');}`);
    }
  }
  return rules.join('\n');
}

/**
 * Film a template. A template is an HTML page exposing:
 *   window.__init({ data, brand, durationSec })  - build the DOM (may be async)
 *   window.__seek(t)                             - draw the exact state at time t (seconds), synchronously
 * Frames are produced by stepping the clock, never by real-time recording, so output is deterministic.
 */
export async function renderVideo({ template, data, durationSec, audioPath, outPath, brand, chromePath, onProgress }) {
  const { width, height, fps } = brand.video;
  const total = Math.round(durationSec * fps);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const browser = await chromium.launch({
    executablePath: chromePath || findChrome(),
    args: ['--no-sandbox', ...gpuArgs(template), '--font-render-hinting=none', '--allow-file-access-from-files']
  });
  let ff;
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(pathToFileURL(path.join(ROOT, 'src/render/templates', `${template}.html`)).href);
    await page.addStyleTag({ content: fontCss(brand) });
    const families = Object.values(brand.fonts).flatMap(f => Object.keys(f.files).map(w => `${w} 40px "${f.family}"`));
    await page.evaluate(async fams => { await Promise.all(fams.map(f => document.fonts.load(f))); }, families);
    await page.evaluate(async ctx => { window.__karaokeWords = (ctx.data && ctx.data.words) || null; await window.__init(ctx); await document.fonts.ready; }, { data, brand, durationSec });
    if (errors.length) throw new Error(`Template error: ${errors[0]}`);

    const args = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-'];
    if (audioPath) args.push('-i', audioPath);
    args.push('-t', String(durationSec), '-c:v', brand.video.codec, '-preset', 'veryfast', '-crf', '20', '-vf', 'scale=in_range=pc:out_range=tv,format=' + brand.video.pixFmt, '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-pix_fmt', brand.video.pixFmt, '-r', String(fps));
    if (audioPath) args.push('-c:a', brand.video.audioCodec, '-b:a', brand.video.audioBitrate, '-ar', '44100', '-ac', '2');
    else args.push('-an');
    args.push('-movflags', '+faststart', outPath);

    ff = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let ffErr = '';
    ff.stderr.on('data', d => { ffErr += d; });
    const exited = new Promise((resolve, reject) => {
      ff.on('close', code => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${ffErr.slice(-400)}`))));
      ff.on('error', reject);
    });
    ff.stdin.on('error', () => { /* surfaced through the close handler */ });

    for (let i = 0; i < total; i++) {
      await page.evaluate(t => window.__seek(t), i / fps);
      const buf = await page.screenshot({ type: 'jpeg', quality: 90 });
      if (!ff.stdin.write(buf)) await once(ff.stdin, 'drain');
      if (onProgress && i % 60 === 0) onProgress(i, total);
    }
    ff.stdin.end();
    await exited;
    if (errors.length) throw new Error(`Template error: ${errors[0]}`);
    return { outPath, frames: total };
  } finally {
    if (ff && ff.exitCode === null) ff.kill('SIGKILL');
    await browser.close();
  }
}

/** Grab one still of a template at time t, for design review without rendering a whole video. */
export async function renderStill({ template, data, durationSec, t, outPath, brand, chromePath }) {
  const { width, height } = brand.video;
  const browser = await chromium.launch({ executablePath: chromePath || findChrome(), args: ['--no-sandbox', ...gpuArgs(template), '--allow-file-access-from-files'] });
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(path.join(ROOT, 'src/render/templates', `${template}.html`)).href);
    await page.addStyleTag({ content: fontCss(brand) });
    const families = Object.values(brand.fonts).flatMap(f => Object.keys(f.files).map(w => `${w} 40px "${f.family}"`));
    await page.evaluate(async fams => { await Promise.all(fams.map(f => document.fonts.load(f))); }, families);
    await page.evaluate(async ctx => { window.__karaokeWords = (ctx.data && ctx.data.words) || null; await window.__init(ctx); await document.fonts.ready; }, { data, brand, durationSec });
    await page.evaluate(x => window.__seek(x), t);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    await page.screenshot({ type: 'png', path: outPath });
    return outPath;
  } finally {
    await browser.close();
  }
}
