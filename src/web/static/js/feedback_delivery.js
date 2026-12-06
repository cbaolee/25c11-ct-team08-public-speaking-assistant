/* ---------- Feedback delivery ----------
   Sends { message, context: { screen, where?, app_version, lang, ua, sent_at }, session_id?, script_title? }
   through this app's server to the team's Discord channel (ADR-022). The server holds the webhook
   and enforces the real limits. The promise never rejects.
   Result: { ok: true } or { ok: false, code: 'rate_limited' | 'timeout' | 'delivery_failed', retryInS? }. */
import { api } from './api.js';

export async function deliverToTeam(payload, key, { call = api } = {}) {
  try {
    const response = await call('/api/feedback', { method: 'POST', json: payload, headers: key ? { 'Idempotency-Key': key } : {} });
    if (response.status === 200) return { ok: true };
    if (response.status === 429) {
      let body;
      try { body = await response.json(); } catch (e) { /* no JSON body */ }
      const value = body && body.retry_after_s;
      const header = response.headers.get('Retry-After');
      const headerValue = header && /^\d+$/.test(header) ? Number(header) : undefined;
      const retryInS = Number.isInteger(value) && value > 0 ? value : Number.isInteger(headerValue) && headerValue > 0 ? headerValue : undefined;
      return { ok: false, code: 'rate_limited', retryInS };
    }
    if (response.status === 504) return { ok: false, code: 'timeout' };
  } catch (e) { /* delivery failed */ }
  return { ok: false, code: 'delivery_failed' };
}

export function newReportKey() {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}
