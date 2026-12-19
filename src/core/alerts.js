// Sends alerts to ONE place. Supports ntfy.sh style topics (plain text POST) and generic JSON webhooks (Slack, Discord, etc).
export async function sendAlerts(alerts, { url, kind = 'ntfy', fetchImpl = globalThis.fetch, title = 'Atomic Reels' } = {}) {
  if (!alerts.length || !url) return { sent: 0 };
  let sent = 0;
  for (const a of alerts) {
    try {
      let res;
      if (kind === 'ntfy') res = await fetchImpl(url, { method: 'POST', headers: { Title: title, Priority: a.level === 'urgent' ? 'urgent' : 'default' }, body: a.text });
      else res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `${a.level === 'urgent' ? '🚨 ' : ''}${title}: ${a.text}`, content: `${title}: ${a.text}` }) });
      if (res && res.ok === false) throw new Error(`HTTP ${res.status}`);
      sent++;
    } catch (e) { console.error(`alert not delivered: ${e.cause?.code || e.message}`); /* an alert that cannot be delivered must never break the pipeline */ }
  }
  return { sent, failed: alerts.length - sent };
}
