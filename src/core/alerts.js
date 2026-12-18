// Sends alerts to ONE place. Supports ntfy.sh style topics (plain text POST) and generic JSON webhooks (Slack, Discord, etc).
export async function sendAlerts(alerts, { url, kind = 'ntfy', fetchImpl = globalThis.fetch, title = 'Atomic Reels' } = {}) {
  if (!alerts.length || !url) return { sent: 0 };
  let sent = 0;
  for (const a of alerts) {
    try {
      if (kind === 'ntfy') await fetchImpl(url, { method: 'POST', headers: { Title: title, Priority: a.level === 'urgent' ? 'urgent' : 'default' }, body: a.text });
      else await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `${a.level === 'urgent' ? '🚨 ' : ''}${title}: ${a.text}`, content: `${title}: ${a.text}` }) });
      sent++;
    } catch { /* an alert that cannot be delivered must never break the pipeline */ }
  }
  return { sent };
}
