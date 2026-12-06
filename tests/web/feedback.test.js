import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.setInterval = () => 0;
globalThis.window = { addEventListener() {} };
globalThis.MutationObserver = class { observe() {} };
globalThis.document = { documentElement: { lang: 'en' }, addEventListener() {}, getElementById() { return { addEventListener() {} }; }, querySelector() { return null; }, querySelectorAll() { return []; } };
const { buildReport, canSend, pickAttempt, sendReport } = await import('../../src/web/static/js/feedback.js');
const { CONFIG } = await import('../../src/web/static/js/state.js');
const storage = () => { const data = new Map(); return { getItem: k => data.get(k) || null, setItem: (k, v) => data.set(k, v) }; };

test('buildReport cleans and validates the request', () => {
  assert.equal(buildReport({ message: ' \u0001 ', screen: 'guide' }).code, 'empty');
  assert.equal(buildReport({ message: 'x'.repeat(CONFIG.FEEDBACK.maxChars + 1), screen: 'guide' }).code, 'too_long');
  assert.equal(buildReport({ message: 'x'.repeat(CONFIG.FEEDBACK.maxChars), screen: 'guide' }).ok, true);
  const report = buildReport({ message: ' a\r\nb\u0001 ', screen: 'guide', where: ' \u0001' + 'w'.repeat(130) + ' ', attach: { email: 'x', sessionId: 'id', scriptTitle: ' ' + 't'.repeat(210) + ' ' } }, 0).report;
  assert.equal(report.message, 'a\nb');
  assert.equal(report.context.where, 'w'.repeat(120));
  assert.equal(report.session_id, 'id');
  assert.equal(report.script_title, 't'.repeat(200));
  assert.equal('email' in report, false);
  const plain = buildReport({ message: 'ok', screen: 'guide', where: ' \u0001 ' }, 0).report;
  assert.equal('where' in plain.context, false);
  assert.equal('session_id' in plain, false);
  assert.equal('script_title' in plain, false);
});

test('canSend enforces cooldown and hourly limits', () => {
  const s = storage(), now = 4000000;
  s.setItem('psa.feedback.sent.u', JSON.stringify([now - 1000]));
  assert.equal(canSend('u', now, s).retryInS, CONFIG.FEEDBACK.cooldownS - 1);
  const times = Array.from({ length: CONFIG.FEEDBACK.sendsPerHour }, (_, i) => now - 1000000 + i);
  s.setItem('psa.feedback.sent.u', JSON.stringify(times));
  assert.equal(canSend('u', now, s).retryInS, Math.ceil((times[0] + 3600000 - now) / 1000));
  assert.equal(canSend('other', now, s).ok, true);
});

test('pickAttempt keeps exact report and key until content or attachment changes', () => {
  let n = 0; const makeKey = () => String(++n);
  const report = buildReport({ message: 'hello', screen: 'guide' }, 0).report;
  const first = pickAttempt(null, report, makeKey);
  const later = buildReport({ message: 'hello', screen: 'guide' }, 1000).report;
  assert.strictEqual(pickAttempt(first, later, makeKey), first);
  assert.strictEqual(first.report, report);
  assert.notEqual(pickAttempt(first, { ...later, message: 'changed' }, makeKey).key, first.key);
  assert.notEqual(pickAttempt(first, { ...later, session_id: 'id' }, makeKey).key, first.key);
});

test('sendReport counts success and passes the key; failures are not counted', async () => {
  const s = storage(), now = () => 4000000; let received;
  assert.deepEqual(await sendReport({}, 'u', { storage: s, now, key: 'key12345', deliver: (report, key) => { received = key; return { ok: true }; } }), { ok: true });
  assert.equal(received, 'key12345');
  assert.equal(canSend('u', now(), s).ok, false);
  const limited = await sendReport({}, 'v', { storage: s, now, deliver: () => ({ ok: false, code: 'rate_limited', retryInS: 42 }) });
  assert.deepEqual(limited, { ok: false, code: 'rate_limited', retryInS: 42 });
  assert.equal(canSend('v', now(), s).ok, true);
  assert.deepEqual(await sendReport({}, 'v', { storage: s, now, deliver: () => { throw Error('offline'); } }), { ok: false, code: 'delivery_failed' });
  assert.equal(canSend('v', now(), s).ok, true);
});

test('sendReport times out without counting', async () => {
  const old = CONFIG.FEEDBACK.timeoutMs, s = storage();
  try {
    CONFIG.FEEDBACK.timeoutMs = 5;
    assert.deepEqual(await sendReport({}, 'u', { storage: s, now: () => 4000000, deliver: () => new Promise(() => {}) }), { ok: false, code: 'timeout' });
    assert.equal(canSend('u', 4000000, s).ok, true);
  } finally { CONFIG.FEEDBACK.timeoutMs = old; }
});
