import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.setInterval = () => 0;
globalThis.window = { addEventListener() {} };
globalThis.MutationObserver = class { observe() {} };
globalThis.document = { addEventListener() {}, getElementById() { return { addEventListener() {} }; }, querySelector() { return null; }, querySelectorAll() { return []; } };
const { deliverToTeam, newReportKey } = await import('../../src/web/static/js/feedback_delivery.js');

test('delivery maps server responses and sends the request', async () => {
  const payload = { message: 'hello' }; let request;
  const call = async (url, options) => { request = { url, options }; return new Response('{"ok":true}', { status: 200 }); };
  assert.deepEqual(await deliverToTeam(payload, 'key12345', { call }), { ok: true });
  assert.equal(request.url, '/api/feedback');
  assert.equal(request.options.method, 'POST');
  assert.strictEqual(request.options.json, payload);
  assert.equal(request.options.headers['Idempotency-Key'], 'key12345');
  const respond = (body, status, headers) => () => new Response(body, { status, headers });
  assert.deepEqual(await deliverToTeam(payload, '', { call: respond('{"ok":true,"delivered":false}', 200) }), { ok: true });
  assert.deepEqual(await deliverToTeam(payload, '', { call: respond('{"retry_after_s":42}', 429) }), { ok: false, code: 'rate_limited', retryInS: 42 });
  assert.deepEqual(await deliverToTeam(payload, '', { call: respond(null, 429, { 'Retry-After': '7' }) }), { ok: false, code: 'rate_limited', retryInS: 7 });
  for (const status of [503, 422]) assert.deepEqual(await deliverToTeam(payload, '', { call: respond(null, status) }), { ok: false, code: 'delivery_failed' });
  assert.deepEqual(await deliverToTeam(payload, '', { call: respond(null, 504) }), { ok: false, code: 'timeout' });
  assert.deepEqual(await deliverToTeam(payload, '', { call: () => { throw Error('offline'); } }), { ok: false, code: 'delivery_failed' });
  assert.deepEqual(await deliverToTeam(payload, '', { call: () => Promise.reject(Error('offline')) }), { ok: false, code: 'delivery_failed' });
});

test('report keys are valid and differ', () => {
  const a = newReportKey(), b = newReportKey();
  assert.match(a, /^[A-Za-z0-9_-]{8,100}$/);
  assert.match(b, /^[A-Za-z0-9_-]{8,100}$/);
  assert.notEqual(a, b);
});
