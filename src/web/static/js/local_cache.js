/* ---------- Local cache (IndexedDB) ----------
   Keeps the last server answers that Home needs, per user, so a page load (F5) can draw Home at once
   and then load the fresh data in the background. Each part is one record, keyed "<user_id>:<part>":
   profile, sessions (the history summaries), baseline, scripts (the saved script list), weekly
   (the latest Weekly Report, or null when there is none yet).
   A record carries CACHE_SCHEMA_VERSION; a record from another version is ignored.
   Every call resolves and never throws: when IndexedDB is missing or fails (private mode, blocked
   storage), reads give null and writes do nothing, so the app simply loads from the network. */

export const CACHE_SCHEMA_VERSION = 1;   // raise when the shape of a cached part changes
export const CACHE_PARTS = ['profile', 'sessions', 'baseline', 'scripts', 'weekly'];
const DB_NAME = 'psa-cache';
const STORE_NAME = 'parts';

const partKey = (userId, part) => userId + ':' + part;

/* Logic over a small key-value store: { get(key), put(key, value), listPrefix(prefix), deletePrefix(prefix) }, each
   returning a promise. Tests pass an in-memory store; the app passes the IndexedDB one below. */
export function createLocalCache(openStore) {
  let storePromise = null;
  const store = () => {
    if (!storePromise) storePromise = Promise.resolve().then(openStore).catch(() => null);
    return storePromise;
  };
  const safely = (fn, fallback) => store().then(s => (s ? fn(s) : fallback)).catch(() => fallback);

  /* Resolves { profile, sessions, baseline, scripts } with only the parts found (a part may be null,
     for example "no baseline yet"), or null when nothing usable is cached for this user. */
  function readAll(userId) {
    if (!userId) return Promise.resolve(null);
    return safely(s => Promise.all(CACHE_PARTS.map(part => s.get(partKey(userId, part)))).then(records => {
      const out = {};
      let found = 0;
      records.forEach((rec, i) => {
        if (rec && rec.version === CACHE_SCHEMA_VERSION && 'data' in rec) { out[CACHE_PARTS[i]] = rec.data; found++; }
      });
      return found ? out : null;
    }), null);
  }
  function savePart(userId, part, data) {
    if (!userId || !CACHE_PARTS.includes(part)) return Promise.resolve();
    return safely(s => s.put(partKey(userId, part), { version: CACHE_SCHEMA_VERSION, saved_at: Date.now(), data }), undefined);
  }
  function clearUser(userId) {
    if (!userId) return Promise.resolve();
    return safely(s => s.deletePrefix(userId + ':'), undefined);   // also removes the report details
  }

  /* Report details, one record per session: "<user_id>:detail:<session_id>". A session's scores
     never change after it is saved, so a cached detail stays right until the session is deleted. */
  const detailKey = (userId, sessionId) => userId + ':detail:' + sessionId;
  function readDetail(userId, sessionId) {
    if (!userId || !sessionId) return Promise.resolve(null);
    return safely(s => s.get(detailKey(userId, sessionId)).then(rec =>
      (rec && rec.version === CACHE_SCHEMA_VERSION && rec.data ? rec.data : null)), null);
  }
  function saveDetail(userId, sessionId, data) {
    if (!userId || !sessionId) return Promise.resolve();
    return safely(s => s.put(detailKey(userId, sessionId), { version: CACHE_SCHEMA_VERSION, saved_at: Date.now(), data }), undefined);
  }
  function deleteDetail(userId, sessionId) {
    if (!userId || !sessionId) return Promise.resolve();
    return safely(s => s.deletePrefix(detailKey(userId, sessionId)), undefined);
  }
  /* Outbox writes (outbox.js), one record per write: "<user_id>:outbox:<key>". */
  const outboxPrefix = userId => userId + ':outbox:';
  const outbox = {
    list: userId => (userId
      ? safely(s => s.listPrefix(outboxPrefix(userId)).then(recs => recs.filter(r => r && r.version === CACHE_SCHEMA_VERSION).map(r => r.data)), [])
      : Promise.resolve([])),
    put: (userId, op) => (userId
      ? safely(s => s.put(outboxPrefix(userId) + op.id, { version: CACHE_SCHEMA_VERSION, saved_at: Date.now(), data: op }), undefined)
      : Promise.resolve()),
    remove: (userId, id) => (userId ? safely(s => s.deletePrefix(outboxPrefix(userId) + id), undefined) : Promise.resolve())
  };
  /* Recordings waiting for an upload, one per kind ('evaluate', 'baseline'):
     "<user_id>:recording:<kind>". IndexedDB keeps the Blob itself, so a reload does not lose it.
     Removed when the server has the result, when the user drops it, or on log out. */
  const RECORDING_KINDS = ['evaluate', 'baseline'];
  const recordingKey = (userId, kind) => userId + ':recording:' + kind;
  const okKind = (userId, kind) => !!userId && RECORDING_KINDS.includes(kind);
  const recordings = {
    get: (userId, kind) => (okKind(userId, kind)
      ? safely(s => s.get(recordingKey(userId, kind)).then(rec => (rec && rec.version === CACHE_SCHEMA_VERSION && rec.data && rec.data.blob ? rec.data : null)), null)
      : Promise.resolve(null)),
    put: (userId, kind, data) => (okKind(userId, kind) && data && data.blob
      ? safely(s => s.put(recordingKey(userId, kind), { version: CACHE_SCHEMA_VERSION, saved_at: Date.now(), data }), undefined)
      : Promise.resolve()),
    remove: (userId, kind) => (okKind(userId, kind) ? safely(s => s.deletePrefix(recordingKey(userId, kind)), undefined) : Promise.resolve())
  };
  return { readAll, savePart, clearUser, readDetail, saveDetail, deleteDetail, outbox, recordings };
}

/* IndexedDB store with the interface above. Rejects when IndexedDB cannot be opened. */
function openIndexedDbStore() {
  const idb = globalThis.indexedDB;
  if (!idb) return Promise.reject(new Error('no indexedDB'));
  return new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE_NAME); };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('indexedDB blocked'));
    req.onsuccess = () => {
      const db = req.result;
      const run = (mode, work) => new Promise((done, fail) => {
        const tx = db.transaction(STORE_NAME, mode);
        const result = work(tx.objectStore(STORE_NAME));
        tx.oncomplete = () => done(result.value);
        tx.onerror = tx.onabort = () => fail(tx.error);
      });
      resolve({
        get: key => run('readonly', os => { const out = {}; os.get(key).onsuccess = e => { out.value = e.target.result; }; return out; }),
        put: (key, value) => run('readwrite', os => { os.put(value, key); return {}; }),
        listPrefix: prefix => run('readonly', os => { const out = {}; os.getAll(IDBKeyRange.bound(prefix, prefix + '￿')).onsuccess = e => { out.value = e.target.result; }; return out; }),
        deletePrefix: prefix => run('readwrite', os => { os.delete(IDBKeyRange.bound(prefix, prefix + '￿')); return {}; })
      });
    };
  });
}

export const localCache = createLocalCache(openIndexedDbStore);
