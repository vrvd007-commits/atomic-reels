// Atomic Academics Reels: shared coordination Worker (Cloudflare Workers + one R2 bucket, no database).
//   PUT  /v/<key>              upload a rendered video            (auth)
//   GET  /v/<key>              serve it to Instagram, with ranges (public)
//   GET  /state/<name>         read a state file, returns ETag    (auth)
//   PUT  /state/<name>         write with If-Match / If-None-Match:* (compare-and-swap, 412 on conflict)  (auth)
//   POST /lease/<key>/acquire  {runnerId, ttlSec}                 (auth) atomic, Worker clock is the only clock
//   POST /lease/<key>/release  {runnerId}                         (auth)
// Secrets: WORKER_TOKEN. Binding: BUCKET (R2).

const json = (obj, status = 200, headers = {}) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...headers } });
const NAME = /^[A-Za-z0-9._-]{1,80}$/;
const KEY = /^[A-Za-z0-9._\/-]{1,200}$/;

function authorised(request, env) {
  const given = request.headers.get('authorization') || '';
  const want = `Bearer ${env.WORKER_TOKEN || ''}`;
  if (!env.WORKER_TOKEN || given.length !== want.length) return false;
  let diff = 0; for (let i = 0; i < want.length; i++) diff |= given.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

export async function handle(request, env, now = () => Date.now()) {
  const url = new URL(request.url);
  const parts = url.pathname.split('/').filter(Boolean);
  const [area, a, b] = parts;
  const method = request.method;

  // ---- public video reads ----
  if (area === 'v' && (method === 'GET' || method === 'HEAD')) {
    const key = parts.slice(1).join('/');
    if (!KEY.test(key) || key.includes('..')) return json({ error: 'bad key' }, 400);
    const head = await env.BUCKET.head(key);
    if (!head) return new Response('not found', { status: 404 });
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') || '');
    const base = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', etag: head.httpEtag || `"${head.etag}"` };
    if (method === 'HEAD') return new Response(null, { status: 200, headers: { ...base, 'content-length': String(head.size) } });
    if (range) {
      const start = Number(range[1]); const end = range[2] ? Math.min(Number(range[2]), head.size - 1) : head.size - 1;
      if (start >= head.size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${head.size}` } });
      const obj = await env.BUCKET.get(key, { range: { offset: start, length: end - start + 1 } });
      return new Response(obj.body, { status: 206, headers: { ...base, 'content-range': `bytes ${start}-${end}/${head.size}`, 'content-length': String(end - start + 1) } });
    }
    const obj = await env.BUCKET.get(key);
    return new Response(obj.body, { status: 200, headers: { ...base, 'content-length': String(head.size) } });
  }

  if (!authorised(request, env)) return json({ error: 'unauthorised' }, 401);

  // ---- video upload ----
  if (area === 'v' && method === 'PUT') {
    const key = parts.slice(1).join('/');
    if (!KEY.test(key) || key.includes('..')) return json({ error: 'bad key' }, 400);
    await env.BUCKET.put(key, await request.arrayBuffer(), { httpMetadata: { contentType: 'video/mp4' } });
    return json({ ok: true, key });
  }

  // ---- state files with compare-and-swap ----
  if (area === 'state' && a && NAME.test(a)) {
    const key = `state/${a}`;
    if (method === 'GET') {
      const obj = await env.BUCKET.get(key);
      if (!obj) return json({ error: 'absent' }, 404);
      return new Response(await obj.text(), { status: 200, headers: { 'content-type': 'application/json', etag: obj.etag } });
    }
    if (method === 'PUT') {
      const ifMatch = request.headers.get('if-match');
      const ifNone = request.headers.get('if-none-match');
      const onlyIf = ifMatch ? { etagMatches: ifMatch } : ifNone === '*' ? { etagDoesNotMatch: '*' } : null;
      if (!onlyIf) return json({ error: 'send If-Match or If-None-Match: *' }, 428);
      const put = await env.BUCKET.put(key, await request.text(), { onlyIf, httpMetadata: { contentType: 'application/json' } });
      if (!put) return json({ error: 'conflict' }, 412);
      return json({ ok: true }, 200, { etag: put.etag });
    }
  }

  // ---- leases ----
  if (area === 'lease' && a && b && method === 'POST') {
    const key = `lease/${a}.json`;
    if (!NAME.test(a)) return json({ error: 'bad key' }, 400);
    const body = await request.json().catch(() => ({}));
    if (!body.runnerId) return json({ error: 'runnerId required' }, 400);
    for (let attempt = 0; attempt < 4; attempt++) {
      const obj = await env.BUCKET.get(key);
      const cur = obj ? JSON.parse(await obj.text()) : null;
      const t = now();
      const live = cur && cur.expiresAtMs > t;
      if (b === 'acquire') {
        if (live && cur.runnerId !== body.runnerId) return json({ ok: false, holder: cur.runnerId, expiresAt: new Date(cur.expiresAtMs).toISOString() });
        const next = { runnerId: body.runnerId, expiresAtMs: t + Math.min(Math.max(Number(body.ttlSec) || 600, 30), 3600) * 1000 };
        const put = await env.BUCKET.put(key, JSON.stringify(next), { onlyIf: obj ? { etagMatches: obj.etag } : { etagDoesNotMatch: '*' } });
        if (put) return json({ ok: true, holder: next.runnerId, expiresAt: new Date(next.expiresAtMs).toISOString() });
        continue; // lost a race: look again
      }
      if (b === 'release') {
        if (cur && cur.runnerId === body.runnerId) {
          const put = await env.BUCKET.put(key, JSON.stringify({ runnerId: body.runnerId, expiresAtMs: 0 }), { onlyIf: { etagMatches: obj.etag } });
          if (!put) continue;
        }
        return json({ ok: true });
      }
      return json({ error: 'unknown lease action' }, 404);
    }
    return json({ ok: false, holder: 'unknown', error: 'contention' });
  }

  return json({ error: 'not found' }, 404);
}

// CORS so the read-only control-room dashboard (opened from a local file) can call /state/*.
// Auth is still the bearer token on every non-video route, so open CORS adds no access.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, if-match, if-none-match',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-expose-headers': 'etag',
};
async function withCors(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const res = await handle(request, env);
  if (request.method !== 'GET' && request.method !== 'HEAD') return res;
  const h = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) h.set(k, v);
  return new Response(res.body, { status: res.status, headers: h });
}

export default { fetch: (request, env) => withCors(request, env) };
