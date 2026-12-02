/* ---------- Feedback reports ----------
   Used by the Feedback Form (end of the Guide) and the Report Modal (Report Flag).
   form -> buildReport -> canSend -> sendReport -> deliverToTeam (feedback_delivery.js).
   Reports go to POST /api/feedback; the server posts them to the team's Discord (ADR-022)
   and enforces the limits. The same limits are checked here first in localStorage per user
   only for a quick answer. */
import { deliverToTeam } from './feedback_delivery.js';
import { CONFIG } from './state.js';

const SENT_KEY = 'psa.feedback.sent.';   // + user_id -> JSON list of send times (ms)
const HOUR_MS = 3600 * 1000;
const UA_MAX_CHARS = 160;
const SCRIPT_TITLE_MAX_CHARS = 200;
// Control characters except tab (\x09) and new line (\x0A); \r\n is turned into \n first.
const CONTROL_CHARS = /[\x00-\x08\x0B-\x1F\x7F]/g;

const store = s => s || (typeof localStorage !== 'undefined' ? localStorage : null);

/* Trims spaces, turns \r\n into \n and drops control characters. */
export function cleanMessage(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').replace(CONTROL_CHARS, '').trim();
}

function shortUserAgent() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return ua.slice(0, UA_MAX_CHARS);
}

function pageLang() {
  if (typeof document !== 'undefined' && document.documentElement.lang) return document.documentElement.lang;
  return typeof navigator !== 'undefined' ? navigator.language || '' : '';
}

/* message: what the user typed. screen: the screen or popup that was open (e.g. 'practice',
   'report_modal'). attach: only the items the user ticked, each left out when not ticked:
   { sessionId, scriptTitle }. Audio, tokens and script text are never added.
   -> { ok: true, report } or { ok: false, code: 'empty' | 'too_long' }. */
export function buildReport({ message, screen, where, attach = {} }, now = Date.now()) {
  const text = cleanMessage(message);
  if (text.length < CONFIG.FEEDBACK.minChars) return { ok: false, code: 'empty' };
  if (text.length > CONFIG.FEEDBACK.maxChars) return { ok: false, code: 'too_long' };
  const report = {
    message: text,
    context: {
      screen: String(screen || ''),
      app_version: CONFIG.APP.version,
      lang: pageLang(),
      ua: shortUserAgent(),
      sent_at: new Date(now).toISOString(),
    },
  };
  const place = cleanMessage(where).slice(0, 120);
  if (place) report.context.where = place;
  if (attach.sessionId) report.session_id = String(attach.sessionId);
  if (attach.scriptTitle) report.script_title = cleanMessage(attach.scriptTitle).slice(0, SCRIPT_TITLE_MAX_CHARS);
  return { ok: true, report };
}

/* Try again with the same text resends the exact body and Idempotency-Key, so a report
   that reached the server once is not posted to Discord twice. Changed text or ticks get a new key. */
export function pickAttempt(pending, report, makeKey) {
  const { sent_at, ...context } = report.context;
  const fingerprint = JSON.stringify({ ...report, context });
  return pending && pending.fingerprint === fingerprint ? pending : { fingerprint, report, key: makeKey() };
}

/* Send times within the last hour, oldest first. */
function readSent(userId, now, storage) {
  const s = store(storage);
  if (!s) return [];
  try {
    const list = JSON.parse(s.getItem(SENT_KEY + userId) || '[]');
    return Array.isArray(list) ? list.filter(t => Number.isFinite(t) && t > now - HOUR_MS && t <= now).sort((a, b) => a - b) : [];
  } catch (e) { return []; }
}

function recordSent(userId, now, storage) {
  const s = store(storage);
  if (!s) return;
  const list = readSent(userId, now, storage);
  list.push(now);
  try { s.setItem(SENT_KEY + userId, JSON.stringify(list)); } catch (e) { /* storage blocked */ }
}

/* -> { ok: true } or { ok: false, code: 'rate_limited', retryInS } where retryInS is how many
   seconds until the next report may be sent. Blocked storage means no count, so sending is allowed. */
export function canSend(userId, now = Date.now(), storage) {
  const key = userId || 'anon';
  const sent = readSent(key, now, storage);
  let waitMs = 0;
  if (sent.length) waitMs = sent[sent.length - 1] + CONFIG.FEEDBACK.cooldownS * 1000 - now;
  if (sent.length >= CONFIG.FEEDBACK.sendsPerHour) {
    waitMs = Math.max(waitMs, sent[sent.length - CONFIG.FEEDBACK.sendsPerHour] + HOUR_MS - now);
  }
  if (waitMs > 0) return { ok: false, code: 'rate_limited', retryInS: Math.ceil(waitMs / 1000) };
  return { ok: true };
}

/* Checks the limits again, then calls deliverToTeam with the report and key, with a timeout of CONFIG.FEEDBACK.timeoutMs.
   A send is counted only when it succeeds.
   -> { ok: true } or { ok: false, code: 'rate_limited' (with retryInS) | 'delivery_failed' | 'timeout' }. */
export function sendReport(report, userId, { now = Date.now, storage, deliver = deliverToTeam, key } = {}) {
  const userKey = userId || 'anon';
  const allowed = canSend(userKey, now(), storage);
  if (!allowed.ok) return Promise.resolve(allowed);
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => resolve({ ok: false, code: 'timeout' }), CONFIG.FEEDBACK.timeoutMs);
  });
  let delivery;
  try { delivery = Promise.resolve(deliver(report, key)); } catch (e) { delivery = Promise.reject(e); }
  const result = delivery.then(
    r => (r && r.ok ? { ok: true } : r && r.code === 'rate_limited' ? { ok: false, code: 'rate_limited', retryInS: r.retryInS } : { ok: false, code: r && r.code === 'timeout' ? 'timeout' : 'delivery_failed' }),
    () => ({ ok: false, code: 'delivery_failed' }),
  );
  return Promise.race([result, timeout]).then(r => {
    clearTimeout(timer);
    if (r.ok) recordSent(userKey, now(), storage);
    return r;
  });
}
