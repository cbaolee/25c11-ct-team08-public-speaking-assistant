'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const outboxModule = import('../../src/web/static/js/outbox.js');

function memoryStore() {
  const rows = new Map();
  return {
    rows,
    list: userId => Promise.resolve([...rows.values()].filter(r => r.userId === userId).map(r => r.op)),
    put: (userId, op) => { rows.set(op.id, { userId, op }); return Promise.resolve(); },
    remove: (userId, id) => { rows.delete(id); return Promise.resolve(); }
  };
}
// send() answers from a script of replies; a reply of 'net' is a network failure.
function scripted(replies) {
  const sent = [];
  const send = op => {
    sent.push({ id: op.id, url: op.url, method: op.method });
    const reply = replies.length ? replies.shift() : { status: 200, json: {} };
    return reply === 'net' ? Promise.reject(new Error('offline')) : Promise.resolve(reply);
  };
  return { sent, send };
}
let counter = 0;
const newId = () => 'key-' + (++counter);
const make = async (replies, extra) => {
  const { createOutbox } = await outboxModule;
  const store = memoryStore(), waits = [], net = scripted(replies);
  const box = createOutbox(Object.assign({ store, send: net.send, newId, wait: ms => { waits.push(ms); return Promise.resolve(); } }, extra));
  return { box, store, waits, sent: net.sent };
};

test('a write that succeeds resolves ok and leaves the outbox', async () => {
  const { box, store } = await make([{ status: 200, json: { id: 's1' } }]);
  const result = await box.submit('u1', { method: 'DELETE', url: '/api/scripts/s1' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.json, { id: 's1' });
  assert.equal(store.rows.size, 0);
  assert.equal(box.pending(), 0);
});

test('retries with backoff and the same key until the server answers', async () => {
  const { box, waits, sent } = await make(['net', { status: 503, json: null }, { status: 429, json: null }, { status: 200, json: {} }]);
  const result = await box.submit('u1', { method: 'PATCH', url: '/api/profile', body: { age: 3 } });
  assert.equal(result.ok, true);
  assert.deepEqual(waits, [1000, 2000, 4000]);
  assert.equal(new Set(sent.map(s => s.id)).size, 1);   // one Idempotency-Key for every try
});

test('request_in_progress is retried, other 409s are final', async () => {
  const { box, sent } = await make([{ status: 409, json: { error_code: 'request_in_progress' } }, { status: 200, json: {} }]);
  assert.equal((await box.submit('u1', { method: 'POST', url: '/api/x' })).ok, true);
  assert.equal(sent.length, 2);
  const second = await make([{ status: 409, json: { error_code: 'script_duplicate_title' } }]);
  const result = await second.box.submit('u1', { method: 'POST', url: '/api/x' });
  assert.equal(result.ok, false);
  assert.equal(second.sent.length, 1);
});

test('a 4xx is final: no retry, and the caller learns it failed', async () => {
  const { box, sent, store } = await make([{ status: 422, json: { error_code: 'invalid_profile' } }]);
  const result = await box.submit('u1', { method: 'PATCH', url: '/api/profile' });
  assert.equal(result.ok, false);
  assert.equal(result.status, 422);
  assert.equal(sent.length, 1);
  assert.equal(store.rows.size, 0);
});

test('version_conflict hands back the latest row', async () => {
  const latest = { id: 's1', title: 'Elsewhere', version: 2 };
  const { box } = await make([{ status: 409, json: { error_code: 'version_conflict', latest } }]);
  const result = await box.submit('u1', { method: 'PATCH', url: '/api/scripts/s1', ifMatch: 1 });
  assert.equal(result.conflict, true);
  assert.deepEqual(result.latest, latest);
});

test('writes to one resource go out in order; others do not wait', async () => {
  const { createOutbox } = await outboxModule;
  const order = [], gates = {};
  const send = op => { order.push(op.method + ' ' + op.url); return new Promise(r => { gates[op.method + op.url] = () => r({ status: 200, json: {} }); }); };
  const box = createOutbox({ store: memoryStore(), send, newId, wait: () => Promise.resolve() });
  const rename = box.submit('u1', { method: 'PATCH', url: '/api/scripts/a' });
  const remove = box.submit('u1', { method: 'DELETE', url: '/api/scripts/a' });
  const other = box.submit('u1', { method: 'DELETE', url: '/api/scripts/b' });
  await new Promise(r => setImmediate(r));
  assert.deepEqual(order, ['PATCH /api/scripts/a', 'DELETE /api/scripts/b']);   // the delete of a waits
  gates['PATCH/api/scripts/a']();
  await rename;
  await new Promise(r => setImmediate(r));
  assert.deepEqual(order, ['PATCH /api/scripts/a', 'DELETE /api/scripts/b', 'DELETE /api/scripts/a']);
  gates['DELETE/api/scripts/a'](); gates['DELETE/api/scripts/b']();
  await Promise.all([remove, other]);
});

test('resume sends what a previous page load left, once each, in order', async () => {
  const { box, store, sent } = await make([]);
  await store.put('u1', { id: 'old-2', method: 'DELETE', url: '/api/sessions/2', resource: '/api/sessions/2', created_at: 2 });
  await store.put('u1', { id: 'old-1', method: 'DELETE', url: '/api/sessions/1', resource: '/api/sessions/1', created_at: 1 });
  await store.put('u2', { id: 'other', method: 'DELETE', url: '/api/x', resource: '/api/x', created_at: 0 });
  assert.equal(await box.resume('u1'), 2);
  await box.resume('u1');   // a second call does not send them twice
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.deepEqual(sent.map(s => s.id), ['old-1', 'old-2']);
  assert.ok(store.rows.has('other'));
});

test('stop ends retrying (log out)', async () => {
  const { createOutbox } = await outboxModule;
  let release;
  const box = createOutbox({ store: memoryStore(), send: () => Promise.reject(new Error('offline')), newId, wait: () => new Promise(r => { release = r; }) });
  const pending = box.submit('u1', { method: 'DELETE', url: '/api/x' });
  await new Promise(r => setImmediate(r));
  box.stop(); release();
  const result = await pending;
  assert.equal(result.cancelled, true);
  assert.equal(box.pending(), 0);
});

test('still sends when storage fails', async () => {
  const { createOutbox } = await outboxModule;
  const broken = { list: () => Promise.reject(new Error('x')), put: () => Promise.reject(new Error('x')), remove: () => Promise.reject(new Error('x')) };
  const box = createOutbox({ store: broken, send: () => Promise.resolve({ status: 204, json: null }), newId, wait: () => Promise.resolve() });
  assert.equal((await box.submit('u1', { method: 'DELETE', url: '/api/x' })).ok, true);
  assert.equal(await box.resume('u1'), 0);
});

test('status 500 stops after MAX_500_RETRIES (3 attempts), removes from store, and resolves failed', async () => {
  const { MAX_500_RETRIES } = await outboxModule;
  assert.equal(MAX_500_RETRIES, 3);
  const errBody = { error_code: 'internal_error', message: 'boom' };
  const { box, store, waits, sent } = await make([
    { status: 500, json: errBody },
    { status: 500, json: errBody },
    { status: 500, json: errBody },
    { status: 200, json: { unexpected: true } }
  ]);
  const result = await box.submit('u1', { method: 'PATCH', url: '/api/schedule/events/e1/occurrences/2027-01-03' });
  assert.equal(result.ok, false);
  assert.equal(result.status, 500);
  assert.deepEqual(result.json, errBody);
  assert.equal(sent.length, 3);
  assert.deepEqual(waits, [1000, 2000]);
  assert.equal(store.rows.size, 0);
  assert.equal(box.pending(), 0);
});

test('a non-500 transient error resets the consecutive 500 counter', async () => {
  const { box, store, sent } = await make([
    { status: 500, json: null },
    { status: 500, json: null },
    { status: 503, json: null },
    { status: 500, json: null },
    { status: 500, json: null },
    'net',
    { status: 500, json: null },
    { status: 200, json: { saved: true } }
  ]);
  const result = await box.submit('u1', { method: 'PATCH', url: '/api/profile', body: { name: 'A' } });
  assert.equal(result.ok, true);
  assert.deepEqual(result.json, { saved: true });
  assert.equal(sent.length, 8);
  assert.equal(store.rows.size, 0);
});

test('503, 429, and network error 0 still retry past 3 attempts', async () => {
  for (const transient of [{ status: 503, json: null }, { status: 429, json: null }, 'net']) {
    const { box, store, sent, waits } = await make([
      transient, transient, transient, transient, { status: 200, json: { ok: 1 } }
    ]);
    const result = await box.submit('u1', { method: 'POST', url: '/api/schedule/events' });
    assert.equal(result.ok, true);
    assert.equal(sent.length, 5);
    assert.deepEqual(waits, [1000, 2000, 4000, 8000]);
    assert.equal(store.rows.size, 0);
  }
});

test('resume waits for queued writes to settle before resolving', async () => {
  const { createOutbox } = await outboxModule;
  const store = memoryStore();
  await store.put('u1', { id: 'del-1', method: 'DELETE', url: '/api/sessions/1', resource: '/api/sessions/1', created_at: 1 });
  let release, settled = false;
  const send = () => new Promise(r => { release = () => r({ status: 204, json: null }); });
  const box = createOutbox({ store, send, newId, wait: () => Promise.resolve() });
  const resuming = box.resume('u1').then(n => { settled = true; return n; });
  const duplicate = box.resume('u1');
  await new Promise(r => setImmediate(r));
  assert.equal(settled, false);
  release();
  assert.equal(await resuming, 1);
  assert.equal(await duplicate, 1);
  assert.equal(store.rows.size, 0);
});
