/* ---------- Feedback delivery (owned by Backend) ----------
   deliverToTeam sends one feedback report from the browser straight to the team. Reports do not
   go through this app's server and are not stored in the database.
   This file is a stub: Backend picks the channel and writes the real call here.

   payload: { message, context: { screen, app_version, lang, ua, sent_at }, email?, session_id?, script_title? }
   result:  Promise<{ ok: true } | { ok: false, code: 'delivery_failed' | 'timeout' }>
   The promise should not reject; feedback.js still treats a rejection as delivery_failed.

   Any key the channel needs is visible in the browser, and the limits in feedback.js can be
   bypassed, so the channel itself must limit how many reports it accepts. */
import { CONFIG } from './state.js';

export function deliverToTeam(payload) {
  if (CONFIG.APP.env === 'dev') {
    console.info('[feedback] report (dev stub, not sent):', payload);
    return Promise.resolve({ ok: true });
  }
  return Promise.resolve({ ok: false, code: 'delivery_failed' });   // no channel yet
}
