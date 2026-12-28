// Automated quality gate for ANY template, including ones Claude invents unattended.
// A template that fails here is never scheduled. It is the substitute for a human saying "yes".
//
// What it proves (all measured in a real browser, not guessed):
//   loads and runs without errors, makes no network calls, is deterministic (seek order does not matter),
//   actually moves, is not blank, keeps text inside phone-safe margins, never overlaps text with text,
//   uses only brand fonts, keeps text readable, ends on the brand call to action, and renders fast enough.
import { chromium } from 'playwright-core';
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, findChrome, fontCss, gpuArgs } from './engine.js';

export const QA_DEFAULTS = {
  sampleCount: 9,
  textSideMin: 48,      // px from left/right edge
  textTopMin: 100,
  textBottomMin: 300,   // Instagram's caption and buttons live in the bottom ~300px
  minFontPx: 34,
  minOpacity: 0.5,      // text fainter than this is mid-fade and is ignored
  overlapFraction: 0.25,
  minDistinctFrames: 3,
  maxFrameMs: 1500,
  maxRenderSec: 420     // estimated whole-video render time ceiling
};

const sha = buf => crypto.createHash('sha1').update(buf).digest('hex');

/** Runs inside the page: describes every visible piece of text. */
function collectText(opts) {
  const out = [];
  const effOpacity = el => { let o = 1; for (let e = el; e; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity || '1'); return o; };
  const visible = el => {
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    }
    return true;
  };
  const paints = x => {
    const cs = getComputedStyle(x);
    const m = /rgba?\(([^)]+)\)/.exec(cs.backgroundColor || '');
    const alpha = m ? (m[1].split(',').length > 3 ? parseFloat(m[1].split(',')[3]) : 1) : 0;
    return alpha > 0.5 || (cs.backgroundImage && cs.backgroundImage !== 'none') || ['CANVAS', 'IMG', 'VIDEO', 'svg'].includes(x.tagName); // text on top of text is an overlap, not an occlusion
  };
  const hasOwnText = el => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 0);
  const all = [...document.body.querySelectorAll('*')];
  const katexRoots = new Set(all.filter(e => e.classList && e.classList.contains('katex') && !e.parentElement.closest('.katex')));
  const consider = [];
  for (const e of all) {
    if (e.closest('[data-qa-ignore]')) continue;
    const inKatex = e.closest('.katex');
    if (inKatex) { if (katexRoots.has(e)) consider.push(e); continue; }
    if (hasOwnText(e)) consider.push(e);
  }
  for (const e of consider) {
    if (!visible(e)) continue;
    const op = effOpacity(e);
    if (op < opts.minOpacity) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    // Skip text hidden behind something that actually paints (a faded-out overlay does not count as covering).
    const cx = Math.min(innerWidth - 1, Math.max(0, (r.left + r.right) / 2)), cy = Math.min(innerHeight - 1, Math.max(0, (r.top + r.bottom) / 2));
    let covered = false;
    for (const x of document.elementsFromPoint(cx, cy)) {
      if (e.contains(x) || x.contains(e)) break;
      if (effOpacity(x) >= opts.minOpacity && paints(x)) { covered = true; break; }
    }
    if (covered) continue;
    const cs = getComputedStyle(e);
    out.push({
      text: (e.textContent || '').trim().slice(0, 40),
      l: r.left, t: r.top, r: r.right, b: r.bottom,
      size: parseFloat(cs.fontSize), family: cs.fontFamily, katex: katexRoots.has(e)
    });
  }
  return out;
}

const addProblem = (arr, code, msg, t) => { if (!arr.some(p => p.code === code)) arr.push({ code, msg, ...(t !== undefined ? { t } : {}) }); };

export async function qaTemplate({ template, data, durationSec, brand, chromePath, cfg = {} }) {
  const q = { ...QA_DEFAULTS, ...(brand.qa || {}), ...cfg };
  const { width: W, height: H, fps } = brand.video;
  const problems = [];
  const stats = {};
  const external = [];
  const jsErrors = [];

  const browser = await chromium.launch({ executablePath: chromePath || findChrome(), args: ['--no-sandbox', ...gpuArgs(template), '--font-render-hinting=none', '--allow-file-access-from-files'] });
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await page.route('**/*', route => {
      const u = route.request().url();
      if (/^(file|data|blob):/.test(u)) return route.continue();
      external.push(u);
      return route.abort();
    });
    page.on('pageerror', e => jsErrors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') jsErrors.push(m.text()); });

    // Baseline: a flat page, to learn how big a featureless JPEG is on this machine.
    await page.setContent('<body style="margin:0;background:#081C42"></body>');
    const blankSize = (await page.screenshot({ type: 'jpeg', quality: 90 })).length;

    await page.goto(pathToFileURL(path.join(ROOT, 'src/render/templates', `${template}.html`)).href);
    await page.addStyleTag({ content: fontCss(brand) });
    const families = Object.values(brand.fonts).flatMap(f => Object.keys(f.files).map(w => `${w} 40px "${f.family}"`));
    await page.evaluate(async fams => { await Promise.all(fams.map(f => document.fonts.load(f))); }, families);

    const hasContract = await page.evaluate(() => typeof window.__init === 'function' && typeof window.__seek === 'function');
    if (!hasContract) { addProblem(problems, 'NO_CONTRACT', 'template must define window.__init and window.__seek'); return { ok: false, problems, stats }; }

    try {
      await page.evaluate(async ctx => { window.__karaokeWords = (ctx.data && ctx.data.words) || null; await window.__init(ctx); await document.fonts.ready; }, { data, brand, durationSec });
    } catch (e) { addProblem(problems, 'INIT_FAILED', String(e.message || e)); return { ok: false, problems, stats }; }

    const allowed = new Set([...Object.values(brand.fonts).map(f => f.family.toLowerCase()), 'sans-serif', 'serif', 'monospace', 'system-ui']);
    const n = q.sampleCount;
    const times = [...Array.from({ length: n }, (_, i) => +(durationSec * (i / (n - 1)) * 0.97).toFixed(3)), +(durationSec - 1 / fps).toFixed(3)];
    const hashes = new Map();
    const frameMs = [];
    const boxesAt = new Map();

    for (const t of times) {
      const t0 = Date.now();
      try { await page.evaluate(x => window.__seek(x), t); } catch (e) { addProblem(problems, 'SEEK_THREW', `seek(${t}): ${e.message}`, t); continue; }
      const buf = await page.screenshot({ type: 'jpeg', quality: 90 });
      frameMs.push(Date.now() - t0);
      hashes.set(t, sha(buf));
      const boxes = await page.evaluate(collectText, { minOpacity: q.minOpacity });
      boxesAt.set(t, boxes);
      if (buf.length < blankSize * 1.3 && boxes.length === 0) addProblem(problems, 'BLANK_FRAME', `frame at ${t}s is nearly blank`, t);
    }

    // Layout checks, per sampled frame.
    for (const [t, boxes] of boxesAt) {
      for (const b of boxes) {
        if (b.l < q.textSideMin || b.r > W - q.textSideMin) addProblem(problems, 'TEXT_OUTSIDE_SIDE_MARGIN', `"${b.text}" at ${t}s spans x ${Math.round(b.l)}-${Math.round(b.r)}`, t);
        if (b.t < q.textTopMin) addProblem(problems, 'TEXT_TOO_HIGH', `"${b.text}" at ${t}s top ${Math.round(b.t)}px is under the Instagram header`, t);
        if (b.b > H - q.textBottomMin) addProblem(problems, 'TEXT_IN_BOTTOM_UI', `"${b.text}" at ${t}s bottom ${Math.round(b.b)}px is under the caption and buttons`, t);
        if (!b.katex && b.size < q.minFontPx) addProblem(problems, 'TEXT_TOO_SMALL', `"${b.text}" is ${b.size}px, minimum ${q.minFontPx}px`, t);
        if (!b.katex && /[\^\\{}$]/.test(b.text)) addProblem(problems, 'RAW_MARKUP', `"${b.text}" at ${t}s shows raw maths or code characters. Render maths with KaTeX or write it in words`, t);
        const fam = b.family.split(',')[0].replace(/["']/g, '').trim().toLowerCase();
        if (!b.katex && !fam.startsWith('katex') && !allowed.has(fam)) addProblem(problems, 'OFF_BRAND_FONT', `"${b.text}" uses ${fam}`, t);
      }
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], c = boxes[j];
        const ix = Math.min(a.r, c.r) - Math.max(a.l, c.l), iy = Math.min(a.b, c.b) - Math.max(a.t, c.t);
        if (ix <= 0 || iy <= 0) continue;
        const small = Math.min((a.r - a.l) * (a.b - a.t), (c.r - c.l) * (c.b - c.t));
        if ((ix * iy) / small > q.overlapFraction) addProblem(problems, 'TEXT_OVERLAP', `"${a.text}" overlaps "${c.text}" at ${t}s`, t);
      }
    }

    // It must move.
    const distinct = new Set(hashes.values()).size;
    stats.distinctFrames = distinct;
    if (distinct < q.minDistinctFrames) addProblem(problems, 'STATIC', `only ${distinct} distinct frames across the video`);

    // Determinism: seeking out of order must reproduce the same picture.
    const tA = times[1], tB = times[Math.floor(times.length / 2)];
    await page.evaluate(x => window.__seek(x), tB);
    await page.evaluate(x => window.__seek(x), tA);
    const again = sha(await page.screenshot({ type: 'jpeg', quality: 90 }));
    if (hashes.has(tA) && again !== hashes.get(tA)) addProblem(problems, 'NON_DETERMINISTIC', `frame at ${tA}s differs depending on what was drawn before it`);

    // It must END on the call to action, visibly (text hidden at opacity 0 or behind something does not count).
    const finalBoxes = boxesAt.get(times.at(-1)) || [];
    const endText = finalBoxes.map(b => b.text).join('').toLowerCase().replace(/\s+/g, '');
    if (!endText.includes(brand.site.toLowerCase())) addProblem(problems, 'MISSING_CTA', `final frame does not visibly show ${brand.site}`);

    // Cost.
    frameMs.sort((a, b) => a - b);
    const medianMs = frameMs[Math.floor(frameMs.length / 2)] || 0;
    stats.medianFrameMs = medianMs;
    stats.estRenderSec = Math.round((medianMs * fps * durationSec) / 1000);
    if (medianMs > q.maxFrameMs) addProblem(problems, 'SLOW_FRAME', `${medianMs}ms per frame`);
    if (stats.estRenderSec > q.maxRenderSec) addProblem(problems, 'SLOW_RENDER', `estimated ${stats.estRenderSec}s to render`);

    if (external.length) addProblem(problems, 'NETWORK_REQUEST', `template tried to load ${external[0]}`);
    if (jsErrors.length) addProblem(problems, 'JS_ERROR', jsErrors[0]);

    return { ok: problems.length === 0, problems, stats };
  } finally {
    await browser.close();
  }
}
