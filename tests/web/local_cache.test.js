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

test('the app instance works without IndexedDB (Node has none)', async () => {
  const { localCache } = await cacheModule;
  await localCache.savePart('u1', 'profile', { id: 'u1' });
  assert.equal(await localCache.readAll('u1'), null);
});
