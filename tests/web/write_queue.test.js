'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const queueModule = import('../../src/web/static/js/write_queue.js');

// A task that stays open until release() is called, and records when it started.
function gate(log, name) {
  let release;
  const done = new Promise(r => { release = r; });
  return { task: () => { log.push(name); return done.then(() => name); }, release: v => release(v) };
}
const tick = () => new Promise(r => setImmediate(r));

test('runs at most four writes at once, the rest in arrival order', async () => {
  const { createWriteQueue } = await queueModule;
  const log = [], q = createWriteQueue(() => 4);
  const gates = [1, 2, 3, 4, 5, 6].map(n => gate(log, 'w' + n));
  const results = gates.map(g => q.run(g.task));
  await tick();
  assert.deepEqual(log, ['w1', 'w2', 'w3', 'w4']);
  assert.deepEqual(q.counts(), { waiting: 2, running: 4 });

  gates[2].release();
  await tick();
  assert.deepEqual(log, ['w1', 'w2', 'w3', 'w4', 'w5']);   // w5 takes the free slot
  gates.forEach(g => g.release());
  assert.deepEqual(await Promise.all(results), ['w1', 'w2', 'w3', 'w4', 'w5', 'w6']);
  assert.deepEqual(q.counts(), { waiting: 0, running: 0 });
});

test('a failed write frees its slot and passes the error on', async () => {
  const { createWriteQueue } = await queueModule;
  const q = createWriteQueue(() => 1);
  const failed = q.run(() => Promise.reject(new Error('offline')));
  const next = q.run(() => Promise.resolve('ok'));
  await assert.rejects(failed, /offline/);
  assert.equal(await next, 'ok');
});

test('a task that throws at once is a rejected write, not a stuck slot', async () => {
  const { createWriteQueue } = await queueModule;
  const q = createWriteQueue(() => 1);
  await assert.rejects(q.run(() => { throw new Error('bad'); }), /bad/);
  assert.equal(await q.run(() => 'next'), 'next');
});

test('reports how many writes wait, so the notice can show and hide', async () => {
  const { createWriteQueue } = await queueModule;
  const seen = [];
  const q = createWriteQueue(() => 1, waiting => seen.push(waiting));
  const first = gate([], 'a');
  q.run(first.task); q.run(() => 'b');
  await tick();
  assert.equal(seen[seen.length - 1], 1);
  first.release();
  await tick(); await tick();
  assert.equal(seen[seen.length - 1], 0);
});

test('reads the limit on each start and never goes below one', async () => {
  const { createWriteQueue } = await queueModule;
  let limit = 0;
  const log = [], q = createWriteQueue(() => limit);
  const a = gate(log, 'a'), b = gate(log, 'b');
  q.run(a.task); q.run(b.task);
  await tick();
  assert.deepEqual(log, ['a']);   // 0 counts as 1
  limit = 4;
  a.release();
  await tick();
  assert.deepEqual(log, ['a', 'b']);
  b.release();
});

test('only POST, PUT, PATCH and DELETE are writes', async () => {
  const { isWrite } = await queueModule;
  assert.deepEqual(['GET', undefined, 'post', 'PUT', 'PATCH', 'DELETE', 'HEAD'].map(isWrite),
    [false, false, true, true, true, true, false]);
});
