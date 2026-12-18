// "Is everything set up?" Run after setup and any time something seems off:   node src/preflight.js [--probe <media_id>]
// Prints one line per check: PASS, WARN or FAIL, with what to do. Never prints a secret. Exit code 1 if anything FAILS.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export async function preflight({ env = process.env, fetchImpl = globalThis.fetch, root, probeMedia = null, exec = (c, a) => execFileSync(c, a, { stdio: 'pipe' }).toString() } = {}) {
  const out = [];
  const add = (level, name, msg) => out.push({ level, name, msg });
  const has = k => !!(env[k] && String(env[k]).trim());

  for (const [bin, args, why] of [['ffmpeg', ['-version'], 'renders video'], ['python3', ['-c', 'import sympy'], 'maths check (pip install sympy)'], ['node', ['-v'], 'runs the pipeline']]) {
    try { exec(bin, args); add('PASS', bin, 'found'); } catch { add('FAIL', bin, `missing: ${why}`); }
  }
  const chrome = [env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].filter(Boolean).find(p => fs.existsSync(p));
  chrome ? add('PASS', 'chrome', chrome) : add('FAIL', 'chrome', 'no Chrome/Chromium found; set CHROME_PATH');
  const music = fs.existsSync(path.join(root, 'assets/music')) ? fs.readdirSync(path.join(root, 'assets/music')).filter(f => /\.(mp3|m4a|wav)$/i.test(f)).length : 0;
  music ? add('PASS', 'music', `${music} tracks`) : add('WARN', 'music', 'no tracks in assets/music (a plain placeholder tone would be used). Run scripts/make-music.sh');
  const voice = JSON.parse(fs.readFileSync(path.join(root, 'config/voice.json'), 'utf8'));
  voice.elevenlabs.voiceId ? add('PASS', 'voice id', 'set') : add('WARN', 'voice id', 'no ElevenLabs voice chosen: the local fallback voice will be used');

  // Worker: auth, state round-trip, public video read.
  if (!has('WORKER_URL') || !has('WORKER_TOKEN')) add('FAIL', 'worker', 'WORKER_URL / WORKER_TOKEN not set');
  else {
    try {
      const auth = { authorization: `Bearer ${env.WORKER_TOKEN}` };
      const bad = await fetchImpl(`${env.WORKER_URL}/state/preflight.json`, { headers: { authorization: 'Bearer wrong' } });
      bad.status === 401 ? add('PASS', 'worker auth', 'rejects a wrong token') : add('FAIL', 'worker auth', `a wrong token got HTTP ${bad.status}: the Worker is not protecting its state`);
      const put = await fetchImpl(`${env.WORKER_URL}/state/preflight.json`, { method: 'PUT', headers: { ...auth, 'if-none-match': '*' }, body: '{}' });
      if (put.ok || put.status === 412) {
        const g = await fetchImpl(`${env.WORKER_URL}/state/preflight.json`, { headers: auth });
        g.ok ? add('PASS', 'worker state', 'read/write works') : add('FAIL', 'worker state', `read HTTP ${g.status}`);
      } else add('FAIL', 'worker state', `write HTTP ${put.status}: check WORKER_TOKEN and the R2 bucket binding`);
      const key = `reels/preflight-${Date.now()}.mp4`;
      const up = await fetchImpl(`${env.WORKER_URL}/v/${key}`, { method: 'PUT', headers: auth, body: new Uint8Array(1024) });
      if (!up.ok) add('FAIL', 'video upload', `HTTP ${up.status}`);
      else {
        const base = env.PUBLIC_VIDEO_BASE || env.WORKER_URL;
        const pub = await fetchImpl(`${base}/v/${key}`, { method: 'HEAD' });
        pub.ok && /video/.test(pub.headers.get('content-type') || '') ? add('PASS', 'public video url', `Instagram can fetch ${base}`) : add('FAIL', 'public video url', `HEAD ${base} returned HTTP ${pub.status}: Instagram needs a public https address`);
        if (!/^https:/.test(base)) add('FAIL', 'public video url', 'must be https');
      }
    } catch (e) { add('FAIL', 'worker', `unreachable: ${e.message}`); }
  }

  // Instagram
  if (!has('META_ACCESS_TOKEN') || !has('IG_USER_ID')) add('FAIL', 'instagram', 'META_ACCESS_TOKEN / IG_USER_ID not set');
  else {
    const v = env.META_API_VERSION || 'v26.0';
    const g = async (p, params = {}) => { const u = new URL(`https://graph.facebook.com/${v}/${p}`); for (const [k, x] of Object.entries({ ...params, access_token: env.META_ACCESS_TOKEN })) u.searchParams.set(k, x); const r = await fetchImpl(u); return { ok: r.ok, body: await r.json().catch(() => ({})) }; };
    try {
      const me = await g(env.IG_USER_ID, { fields: 'username,account_type,media_count' });
      if (!me.ok) add('FAIL', 'instagram account', `${me.body.error?.message || 'error'} (code ${me.body.error?.code}). ${me.body.error?.code === 190 ? 'The token is invalid or expired: make a new one.' : 'Check IG_USER_ID and the token permissions.'}`);
      else {
        add('PASS', 'instagram account', `@${me.body.username} (${me.body.account_type || 'type unknown'}, ${me.body.media_count} posts)`);
        if (me.body.username && me.body.username.toLowerCase() !== 'atomicacademics') add('WARN', 'instagram account', `expected @atomicacademics but the token points at @${me.body.username}`);
        if (me.body.account_type && !/BUSINESS/i.test(me.body.account_type)) add('WARN', 'instagram account', 'API publishing is most reliable on a Business account; this one reports ' + me.body.account_type);
      }
      const q = await g(`${env.IG_USER_ID}/content_publishing_limit`, { fields: 'quota_usage,config' });
      q.ok ? add('PASS', 'publishing quota', `${q.body.data?.[0]?.quota_usage ?? 0} of ${q.body.data?.[0]?.config?.quota_total ?? 100} used in 24h`) : add('FAIL', 'publishing quota', q.body.error?.message || 'error: the token may lack instagram_content_publish');
      if (probeMedia) {
        const { DEFAULT_METRICS } = await import('./publish/insights.js');
        for (const [k, name] of Object.entries(DEFAULT_METRICS)) { const r = await g(`${probeMedia}/insights`, { metric: name }); r.ok ? add('PASS', `metric ${name}`, 'accepted') : add('WARN', `metric ${name}`, `${r.body.error?.message || 'rejected'}. Edit DEFAULT_METRICS in src/publish/insights.js.`); }
      }
    } catch (e) { add('FAIL', 'instagram', `unreachable: ${e.message}`); }
  }

  // ElevenLabs
  if (!has('ELEVENLABS_API_KEY')) add('WARN', 'elevenlabs', 'no key: every Reel will use the local fallback voice');
  else {
    try {
      const r = await fetchImpl('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': env.ELEVENLABS_API_KEY } });
      if (!r.ok) add('FAIL', 'elevenlabs', `HTTP ${r.status}: the key is wrong or lacks permission`);
      else { const s = await r.json(); const left = (s.character_limit || 0) - (s.character_count || 0); add(left > 3000 ? 'PASS' : 'WARN', 'elevenlabs', `${s.tier} plan, ${left} characters left this period (a day of Reels uses roughly 1,000)`); }
    } catch (e) { add('WARN', 'elevenlabs', `unreachable: ${e.message}`); }
  }
  has('ALERT_URL') ? add('PASS', 'alerts', 'ALERT_URL set (send a test with: node src/preflight.js --alert-test)') : add('WARN', 'alerts', 'no ALERT_URL: you will not be told when something fails');
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const { ROOT } = await import('./render/engine.js');
  const i = process.argv.indexOf('--probe');
  const res = await preflight({ root: ROOT, probeMedia: i > 0 ? process.argv[i + 1] : null });
  if (process.argv.includes('--alert-test')) { const { sendAlerts } = await import('./core/alerts.js'); await sendAlerts([{ level: 'warn', text: 'Test alert from Atomic Reels: if you can read this, alerts work.' }], { url: process.env.ALERT_URL, kind: process.env.ALERT_KIND || 'ntfy' }); }
  for (const r of res) console.log(`${r.level.padEnd(4)}  ${r.name.padEnd(18)} ${r.msg}`);
  process.exitCode = res.some(r => r.level === 'FAIL') ? 1 : 0;
}
