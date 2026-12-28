// Instagram Graph API publisher for Reels: create container -> poll status -> media_publish.
// The API version is configuration, never hard-coded: set META_API_VERSION and verify it with
// `node src/preflight.js` during setup.

export class MetaError extends Error {
  constructor(message, { status, code, subcode, type, raw, call } = {}) {
    super(message);
    this.name = 'MetaError';
    this.call = call;
    this.fbtrace = raw?.error?.fbtrace_id;
    this.status = status;
    this.code = code;
    this.subcode = subcode;
    this.type = type;
    this.raw = raw;
    // Classes of failure the caller treats differently:
    this.tokenProblem = [190, 102, 463, 467].includes(code) || type === 'OAuthException' && [190, 102].includes(code);
    this.rateLimited = [4, 17, 32, 613].includes(code);
  }
  /** Everything needed to diagnose it later, on one line (goes into the log, the alert and the Doctor agent). */
  detail() {
    return [`${this.message}`, `[HTTP ${this.status ?? '?'} code ${this.code ?? '-'} subcode ${this.subcode ?? '-'} type ${this.type ?? '-'} call ${this.call ?? '-'} trace ${this.fbtrace ?? '-'}]`].join(' ');
  }
}

export class QuotaError extends Error {
  constructor(message, usage, total) { super(message); this.name = 'QuotaError'; this.usage = usage; this.total = total; }
}

export class ContainerError extends Error {
  constructor(message, statusCode, detail) { super(message); this.name = 'ContainerError'; this.statusCode = statusCode; this.detail = detail; }
}

const defaultSleep = ms => new Promise(r => setTimeout(r, ms));

export class MetaPublisher {
  constructor({ igUserId, token, apiVersion = 'v26.0', host = 'https://graph.facebook.com', fetchImpl = globalThis.fetch, sleep = defaultSleep, retryCfg, isAiGenerated = false }) {
    if (!igUserId || !token) throw new Error('MetaPublisher needs igUserId and token');
    Object.assign(this, { igUserId, token, apiVersion, host, fetchImpl, sleep, isAiGenerated });
    this.retryCfg = retryCfg || { metaErrorCodes: [2207052, 2207076, 2207117], containerStatusesToRetry: ['ERROR', 'EXPIRED'], retryDelaySec: 60, maxRetries: 1 };
  }

  url(p, params = {}) {
    const u = new URL(`${this.host}/${this.apiVersion}/${p}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    return u;
  }

  async call(method, p, params = {}) {
    const all = { ...params, access_token: this.token };
    const u = method === 'GET' ? this.url(p, all) : this.url(p);
    const init = method === 'GET' ? { method } : { method, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(Object.entries(all).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])) };
    const res = await this.fetchImpl(u, init);
    let body;
    try { body = await res.json(); } catch { body = {}; }
    if (!res.ok || body.error) {
      const e = body.error || {};
      throw new MetaError(e.message || `HTTP ${res.status}`, { status: res.status, code: e.code, subcode: e.error_subcode, type: e.type, raw: body, call: `${method} ${p}` });
    }
    return body;
  }

  /** Publishing quota in the rolling 24h window. */
  async quota() {
    const b = await this.call('GET', `${this.igUserId}/content_publishing_limit`, { fields: 'quota_usage,config' });
    const row = (b.data || [])[0] || {};
    return { usage: row.quota_usage ?? 0, total: row.config?.quota_total ?? 100 };
  }

  async createContainer({ videoUrl, caption }) {
    const b = await this.call('POST', `${this.igUserId}/media`, {
      media_type: 'REELS', video_url: videoUrl, caption, share_to_feed: true, thumb_offset: 7000, // cover from mid-video, so the grid shows the picture
      ...(this.isAiGenerated ? { is_ai_generated: true } : {})
    });
    return b.id;
  }

  async containerStatus(id) {
    return this.call('GET', id, { fields: 'status_code,status' });
  }

  async waitForContainer(id, { timeoutSec = 300, pollSec = 5 } = {}) {
    const deadline = timeoutSec;
    let waited = 0;
    for (;;) {
      const s = await this.containerStatus(id);
      if (s.status_code === 'FINISHED') return s;
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new ContainerError(`container ${s.status_code}`, s.status_code, s.status);
      if (waited >= deadline) throw new ContainerError('container still processing after timeout', 'TIMEOUT', s.status);
      await this.sleep(pollSec * 1000);
      waited += pollSec;
    }
  }

  async publishContainer(id) {
    const b = await this.call('POST', `${this.igUserId}/media_publish`, { creation_id: id });
    return b.id;
  }

  async recentMedia(limit = 12) {
    const b = await this.call('GET', `${this.igUserId}/media`, { fields: 'id,caption,timestamp,permalink,media_product_type', limit });
    return b.data || [];
  }

  /** Did a post with this caption already go out since `sinceIso`? Used to recover after a crash without double posting. */
  async findPublishedByCaption(caption, sinceIso) {
    const key = caption.trim().slice(0, 80);
    const since = new Date(sinceIso).getTime();
    const media = await this.recentMedia(25);
    return media.find(m => (m.caption || '').trim().slice(0, 80) === key && new Date(m.timestamp).getTime() >= since) || null;
  }

  isRetryable(err) {
    if (err instanceof ContainerError) return this.retryCfg.containerStatusesToRetry.includes(err.statusCode);
    if (err instanceof MetaError) {
      if (err.tokenProblem) return false;
      return this.retryCfg.metaErrorCodes.includes(err.code) || this.retryCfg.metaErrorCodes.includes(err.subcode);
    }
    return false;
  }

  /**
   * Full publish with the retry policy: on a listed Meta error or a container in ERROR/EXPIRED,
   * wait retryDelaySec and start again with a fresh container, once. `onContainer(id)` is called as soon as a
   * container exists so the caller can persist it BEFORE media_publish (crash safety).
   */
  async publishReel({ videoUrl, caption, onContainer = async () => {}, pollOpts }) {
    let attempt = 0;
    for (;;) {
      let containerId;
      try {
        containerId = await this.createContainer({ videoUrl, caption });
        await onContainer(containerId, attempt);
        await this.waitForContainer(containerId, pollOpts);
        const mediaId = await this.publishContainer(containerId);
        return { mediaId, containerId, attempts: attempt + 1 };
      } catch (err) {
        err.containerId = containerId;
        if (attempt < this.retryCfg.maxRetries && this.isRetryable(err)) {
          attempt++;
          await this.sleep(this.retryCfg.retryDelaySec * 1000);
          continue;
        }
        err.attempts = attempt + 1;
        throw err;
      }
    }
  }
}
