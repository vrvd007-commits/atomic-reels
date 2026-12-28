// Shared 3D studio for the premium experiment scenes. Deterministic: everything is a function of t.
(function () {
  const { clamp, ease, prog } = RK;
  const soft = /SwiftShader|llvmpipe|Software/i;
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

  function stage(root, { fov = 42, exposure = 1.0 } = {}) {
    const T = window.THREE;
    const r = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    const gl = r.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
    // A machine without a GPU (the cloud backup) draws at two thirds size so a long Reel still finishes in time.
    const scale = info && soft.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) ? 0.62 : 1;
    r.setPixelRatio(scale); r.setSize(1080, 1920);
    r.shadowMap.enabled = true; r.shadowMap.type = T.PCFSoftShadowMap;
    r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = exposure;
    Object.assign(r.domElement.style, { position: 'absolute', left: '0', top: '0' });
    root.appendChild(r.domElement);
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(fov, 1080 / 1920, 0.1, 2000);
    const pm = new T.PMREMGenerator(r);
    scene.environment = pm.fromScene(new T.RoomEnvironment(), 0.04).texture;
    return { T, r, scene, camera, draw: () => r.render(scene, camera) };
  }
  function sky(T, scene, stops) {
    const c = document.createElement('canvas'); c.width = 4; c.height = 512;
    const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 512);
    stops.forEach(([o, col]) => gr.addColorStop(o, col)); g.fillStyle = gr; g.fillRect(0, 0, 4, 512);
    const tx = new T.CanvasTexture(c); tx.colorSpace = T.SRGBColorSpace; scene.background = tx;
  }
  function sun(T, scene, color, intensity, pos, span = 80) {
    const l = new T.DirectionalLight(color, intensity); l.position.set(...pos); l.castShadow = true;
    l.shadow.mapSize.set(2048, 2048); l.shadow.bias = -0.0004; l.shadow.normalBias = 0.05;
    Object.assign(l.shadow.camera, { left: -span, right: span, top: span, bottom: -span, far: 600 });
    scene.add(l); return l;
  }
  const mat = (T, color, o = {}) => new T.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, ...o });
  function mesh(T, parent, geo, material, x = 0, y = 0, z = 0) {
    const m = new T.Mesh(geo, material); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m;
  }
  // Camera keyframes: [[fraction of video, [pos], [target]], ...], eased between.
  function path(T, camera, keys, u) {
    let i = 0; while (i < keys.length - 2 && u > keys[i + 1][0]) i++;
    const a = keys[i], b = keys[i + 1], k = ease.inOut(clamp((u - a[0]) / (b[0] - a[0])));
    camera.position.fromArray(a[1]).lerp(new T.Vector3(...b[1]), k);
    camera.lookAt(new T.Vector3(...a[2]).lerp(new T.Vector3(...b[2]), k));
  }
  // Overlay text: hook at the top, up to three info cards, word captions and the closing card.
  function overlay(root, brand, data, durationSec) {
    const { el, theme, brandBar, captionLayer, endCard } = RK;
    const C = brand.colors, F = brand.fonts;
    el(root, 'div', { position: 'absolute', left: 0, right: 0, top: 0, height: '620px', background: 'linear-gradient(rgba(5,8,18,0.86), rgba(5,8,18,0))' });
    el(root, 'div', { position: 'absolute', left: 0, right: 0, bottom: 0, height: '760px', background: 'linear-gradient(rgba(5,8,18,0), rgba(5,8,18,0.88) 55%)' });
    brandBar(root, brand, true);
    const title = el(root, 'div', { position: 'absolute', left: '72px', right: '72px', top: '200px', textAlign: 'center', font: `400 84px/1.08 '${F.display.family}'`, color: C.cream, textShadow: '0 6px 30px rgba(0,0,0,0.7)' });
    String(data.title || data.hook).split(/(\*[^*]+\*)/).filter(Boolean).forEach(p => el(title, 'span', { color: p[0] === '*' ? C.orange : C.cream, whiteSpace: p[0] === '*' ? 'nowrap' : 'normal' }, p.replace(/\*/g, '')));
    // Cards share one spot; each replaces the one before. at = fraction of the video.
    const list = (data.cards || []).map(c => {
      const d = el(root, 'div', { position: 'absolute', left: '90px', right: '90px', top: '1125px', height: '215px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px', borderRadius: '30px', background: 'rgba(8,14,32,0.84)', border: '2px solid rgba(255,249,241,0.16)', color: C.cream, opacity: 0 });
      if (c.label) el(d, 'div', { font: `800 34px '${F.body.family}'`, color: C.orange }, c.label);
      const b = el(d, 'div', { font: `800 54px '${F.body.family}'`, whiteSpace: 'nowrap' });
      if (c.latex) katex.render(c.latex, b, { throwOnError: false }); else b.textContent = c.text;
      return { d, at: c.at };
    });
    const caps = captionLayer(root, brand, data.captions || [], { top: 1360 });
    const end = endCard(root, brand, data.cta || { headline: 'Free weekly study email', sub: brand.site }, durationSec - 2.4);
    return t => {
      const u = t / durationSec;
      list.forEach((c, i) => {
        const next = list[i + 1] ? list[i + 1].at : 2;
        const k = prog(u, c.at, c.at + 0.03) * (u < next ? 1 : 0);
        c.d.style.opacity = String(k); c.d.style.transform = `translateY(${(1 - k) * 40}px)`;
      });
      caps(t); end(t);
    };
  }
  window.R3 = { stage, sky, sun, mat, mesh, path, overlay, rnd, reseed: () => { seed = 7; } };
})();
