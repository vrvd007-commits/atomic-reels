// Helpers shared by every format template. Loaded with a plain <script> tag; exposes window.RK.
(function () {
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const ease = {
    out: t => 1 - Math.pow(1 - t, 3),
    inOut: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    back: t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
    lin: t => t
  };
  // progress of t through [a, b], eased, clamped to 0..1
  const prog = (t, a, b, fn = ease.out) => fn(clamp((t - a) / (b - a)));

  function el(parent, tag, css = {}, text) {
    const e = document.createElement(tag);
    Object.assign(e.style, css);
    if (text !== undefined) e.textContent = text;
    parent.appendChild(e);
    return e;
  }

  function theme(brand) {
    const c = brand.colors;
    const r = document.documentElement.style;
    r.setProperty('--navy', c.navy); r.setProperty('--deep', c.deepNavy); r.setProperty('--cream', c.cream);
    r.setProperty('--orange', c.orange); r.setProperty('--blue', c.blue);
    document.body.style.margin = '0';
    document.body.style.width = brand.video.width + 'px';
    document.body.style.height = brand.video.height + 'px';
    document.body.style.overflow = 'hidden';
    document.body.style.fontFamily = `'${brand.fonts.body.family}', sans-serif`;
  }

  // Shrinks an element's font until it fits inside maxW x maxH, so long text can never spill onto other text.
  function fit(node, { maxW = Infinity, maxH = Infinity, min = 34 } = {}) {
    let size = parseFloat(getComputedStyle(node).fontSize);
    while (size > min && (node.scrollWidth > maxW + 1 || node.scrollHeight > maxH + 1)) { size -= 2; node.style.fontSize = size + 'px'; }
    return size;
  }

  // When the voice reaches a cue: { word, n } = the n-th spoken "word"; { at: 0..1 } = that far through the speech.
  function cueTime(cue, words, start, end) {
    const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cue && cue.word && words) { let k = cue.n || 1; for (const w of words) if (norm(w.w) === norm(cue.word) && --k === 0) return w.t0; }
    if (cue && typeof cue.at === 'number') return start + cue.at * (end - start);
    return null;
  }

  // Top brand lockup, kept inside the safe zone.
  function brandBar(root, brand, dark = true) {
    const bar = el(root, 'div', { position: 'absolute', left: '72px', top: '120px', display: 'flex', alignItems: 'center', gap: '18px' });
    el(bar, 'div', { width: '26px', height: '26px', borderRadius: '50%', background: brand.colors.orange });
    el(bar, 'div', { font: `800 34px '${brand.fonts.body.family}'`, letterSpacing: '4px', color: dark ? brand.colors.cream : brand.colors.navy }, 'ATOMIC ACADEMICS');
    return bar;
  }

  // Burned-in captions: one chunk at a time, popping in, inside the lower safe area.
  function captionLayer(root, brand, track, opts = {}) {
    const words = window.__karaokeWords;
    return words && words.length ? karaokeLayer(root, brand, words, opts) : plainCaptionLayer(root, brand, track, opts);
  }

  // Word-by-word captions that follow the voice: spoken words are bright (orange for key words), upcoming words are dim.
  function karaokeLayer(root, brand, words, opts = {}) {
    const C = brand.colors, fam = brand.fonts.body.family;
    const box = el(root, 'div', { position: 'absolute', left: brand.safeZone.side + 'px', right: brand.safeZone.side + 'px', top: (opts.top || 1380) + 'px', height: '190px' });
    const pages = []; let cur = [];
    const textLen = ws => ws.map(x => x.w).join(' ').length;
    for (const w of words) {
      const prev = cur[cur.length - 1];
      if (cur.length && (textLen([...cur, w]) > 26 || /[.?!]$/.test(prev.w) || (/[,;:]$/.test(prev.w) && cur.length >= 3))) { pages.push(cur); cur = []; }
      cur.push(w);
    }
    if (cur.length) pages.push(cur);
    const els = pages.map(pg => {
      const d = el(box, 'div', { position: 'absolute', inset: '0', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: '0' });
      const inner = el(d, 'div', { font: `800 62px/1.18 '${fam}'`, textAlign: 'center', maxWidth: '100%' });
      const spans = pg.map((w, i) => ({ w, s: el(inner, 'span', {}, w.w + (i < pg.length - 1 ? ' ' : '')) }));
      fit(inner, { maxW: 1080 - 2 * brand.safeZone.side, min: 36 }); // a long word such as the website address must not leave the screen
      return { d, t0: pg[0].t0, spans };
    });
    const lastEnd = words[words.length - 1].t1;
    return t => {
      let idx = -1; els.forEach((e, i) => { if (e.t0 - 0.12 <= t) idx = i; });
      els.forEach((e, i) => {
        const on = i === idx && (i < els.length - 1 || t < lastEnd + 0.9);
        e.d.style.opacity = on ? '1' : '0';
        if (on) e.spans.forEach(({ w, s }) => { s.style.color = t >= w.t0 ? (w.key ? C.orange : C.cream) : 'rgba(255,249,241,0.30)'; });
      });
    };
  }

  function plainCaptionLayer(root, brand, track, opts = {}) {
    const box = el(root, 'div', {
      position: 'absolute', left: brand.safeZone.side + 'px', right: brand.safeZone.side + 'px',
      top: (opts.top || 1380) + 'px', height: '150px', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center'
    });
    const txt = el(box, 'div', {
      font: `800 58px/1.15 '${brand.fonts.body.family}'`, color: brand.colors.cream, padding: '10px 26px', borderRadius: '22px',
      background: 'rgba(8,28,66,0.78)', opacity: '0'
    });
    return t => {
      const c = track.find(x => t >= x.t0 && t < x.t1);
      if (!c) { txt.style.opacity = '0'; return; }
      if (txt.textContent !== c.text) txt.textContent = c.text;
      const k = prog(t, c.t0, c.t0 + 0.12);
      txt.style.opacity = String(k);
      txt.style.transform = `scale(${0.94 + 0.06 * k})`;
    };
  }

  // Final call-to-action card shared by all formats.
  function endCard(root, brand, cta, startAt) {
    const card = el(root, 'div', {
      position: 'absolute', inset: '0', background: brand.colors.deepNavy, display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', gap: '34px', opacity: '0', textAlign: 'center',
      padding: `0 ${brand.safeZone.side}px`
    });
    el(card, 'div', { width: '34px', height: '34px', borderRadius: '50%', background: brand.colors.orange });
    el(card, 'div', { font: `400 96px/1.05 '${brand.fonts.display.family}'`, color: brand.colors.cream }, cta.headline);
    if (cta.sub && cta.sub !== brand.site) el(card, 'div', { font: `500 48px/1.3 '${brand.fonts.body.family}'`, color: brand.colors.cream, opacity: '0.85' }, cta.sub);
    el(card, 'div', { font: `800 54px '${brand.fonts.body.family}'`, color: brand.colors.deepNavy, background: brand.colors.orange, padding: '22px 44px', borderRadius: '999px', marginTop: '20px' }, brand.site);
    return t => {
      const k = prog(t, startAt, startAt + 0.35);
      card.style.opacity = String(k);
      card.style.transform = `translateY(${(1 - k) * 40}px)`;
    };
  }

  window.RK = { fit, cueTime, clamp, ease, prog, el, theme, brandBar, captionLayer, endCard };
})();
