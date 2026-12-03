'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const cacheModule = import('../../src/web/static/js/local_cache.js');

// In-memory store with the same interface as the IndexedDB one.
function memoryStore() {
  const map = new Map();
  return {
    map,
    get: key => Promise.resolve(map.get(key)),
    put: (key, value) => { map.set(key, value); return Promise.resolve(); },
    listPrefix: prefix => Promise.resolve([...map.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v)),
    deletePrefix: prefix => { [...map.keys()].filter(k => k.startsWith(prefix)).forEach(k => map.delete(k)); return Promise.resolve(); }
  };
}

test('reads back the saved parts of one user, including a null part', async () => {
  const { createLocalCache } = await cacheModule;
  const cache = createLocalCache(() => memoryStore());
  await cache.savePart('u1', 'profile', { id: 'u1', display_name: 'A' });
  await cache.savePart('u1', 'baseline', null);   // "no baseline yet" is a real answer
  const all = await cache.readAll('u1');
  assert.deepEqual(all, { profile: { id: 'u1', display_name: 'A' }, baseline: null });
});

test('keeps users apart and clears only one user', async () => {
  const { createLocalCache } = await cacheModule;
  const cache = createLocalCache(() => memoryStore());
  await cache.savePart('u1', 'profile', { id: 'u1' });
  await cache.savePart('u2', 'profile', { id: 'u2' });
  await cache.clearUser('u1');
  assert.equal(await cache.readAll('u1'), null);
  assert.deepEqual(await cache.readAll('u2'), { profile: { id: 'u2' } });
});

test('ignores records from another schema version', async () => {
  const { createLocalCache, CACHE_SCHEMA_VERSION } = await cacheModule;
  const store = memoryStore();
  store.map.set('u1:profile', { version: CACHE_SCHEMA_VERSION + 1, data: { id: 'u1' } });
  const cache = createLocalCache(() => store);
  assert.equal(await cache.readAll('u1'), null);
});

test('ignores unknown parts and a missing user id', async () => {
  const { createLocalCache } = await cacheModule;
  const store = memoryStore();
  const cache = createLocalCache(() => store);
  await cache.savePart('u1', 'password', 'x');
  await cache.savePart(null, 'profile', { id: 'x' });
  assert.equal(store.map.size, 0);
  assert.equal(await cache.readAll(null), null);
});

test('falls back quietly when the store cannot be opened (private mode)', async () => {
  const { createLocalCache } = await cacheModule;
  const cache = createLocalCache(() => Promise.reject(new Error('blocked')));
  await cache.savePart('u1', 'profile', { id: 'u1' });
  await cache.clearUser('u1');
  assert.equal(await cache.readAll('u1'), null);
});

test('falls back quietly when a read fails', async () => {
  const { createLocalCache } = await cacheModule;
  const store = memoryStore();
  store.get = () => Promise.reject(new Error('read failed'));
  const cache = createLocalCache(() => store);
  assert.equal(await cache.readAll('u1'), null);
});

test('saves, reads and deletes one report detail', async () => {
  const { createLocalCache } = await cacheModule;
  const cache = createLocalCache(() => memoryStore());
  const entry = { detail: { overall: 80, has_audio: true }, audio_url: 'memory://a', url_expires_at: 123 };
  await cache.saveDetail('u1', 's1', entry);
  await cache.saveDetail('u1', 's2', { detail: { overall: 60 } });
  assert.deepEqual(await cache.readDetail('u1', 's1'), entry);
  assert.equal(await cache.readDetail('u2', 's1'), null);   // another user never reads it
  await cache.deleteDetail('u1', 's1');
  assert.equal(await cache.readDetail('u1', 's1'), null);
  assert.deepEqual(await cache.readDetail('u1', 's2'), { detail: { overall: 60 } });
});

test('report details do not show up as Home parts and leave with the user', async () => {
  const { createLocalCache } = await cacheModule;
  const cache = createLocalCache(() => memoryStore());
  await cache.saveDetail('u1', 's1', { detail: {} });
  assert.equal(await cache.readAll('u1'), null);
  await cache.clearUser('u1');
  assert.equal(await cache.readDetail('u1', 's1'), null);
});

test('keeps outbox writes per user until they are removed', async () => {
  const { createLocalCache } = await cacheModule;
  const cache = createLocalCache(() => memoryStore());
  await cache.outbox.put('u1', { id: 'k1', url: '/api/x' });
  await cache.outbox.put('u1', { id: 'k2', url: '/api/y' });
  await cache.outbox.put('u2', { id: 'k3', url: '/api/z' });
  assert.deepEqual((await cache.outbox.list('u1')).map(op => op.id).sort(), ['k1', 'k2']);
  await cache.outbox.remove('u1', 'k1');
  assert.deepEqual((await cache.outbox.list('u1')).map(op => op.id), ['k2']);
  await cache.clearUser('u1');   // log out drops unsent writes too
  assert.deepEqual(await cache.outbox.list('u1'), []);
  assert.equal((await cache.outbox.list('u2')).length, 1);
});

test('keeps one recording per kind until it is removed', async () => {
  const { createLocalCache } = await cacheModule;
  const cache = createLocalCache(() => memoryStore());
  const blob = { size: 3 };   // stands for a Blob; IndexedDB stores the real one as it is
  await cache.recordings.put('u1', 'evaluate', { blob, mime: 'audio/webm', txt: { text: 'Hi.' } });
  await cache.recordings.put('u1', 'evaluate', { blob, mime: 'audio/ogg' });   // a new recording replaces it
  await cache.recordings.put('u1', 'baseline', { blob, mime: 'audio/webm' });
  assert.equal((await cache.recordings.get('u1', 'evaluate')).mime, 'audio/ogg');
  assert.equal(await cache.recordings.get('u2', 'evaluate'), null);
  await cache.recordings.remove('u1', 'evaluate');
  assert.equal(await cache.recordings.get('u1', 'evaluate'), null);
  assert.ok(await cache.recordings.get('u1', 'baseline'));
  await cache.clearUser('u1');   // log out
  assert.equal(await cache.recordings.get('u1', 'baseline'), null);
});

test('ignores unknown kinds and entries without audio', async () => {
  const { createLocalCache } = await cacheModule;
  const store = memoryStore();
  const cache = createLocalCache(() => store);
  await cache.recordings.put('u1', 'video', { blob: {} });
  await cache.recordings.put('u1', 'evaluate', { mime: 'audio/webm' });
  assert.equal(store.map.size, 0);
});

test('the app instance works without IndexedDB (Node has none)', async () => {
  const { localCache } = await cacheModule;
  await localCache.savePart('u1', 'profile', { id: 'u1' });
  assert.equal(await localCache.readAll('u1'), null);
});
