/* ---------- Outbox: writes that survive a bad network and a page reload ----------
   Each write gets one random Idempotency-Key and is kept (IndexedDB, per user) until the server
   has given a final answer, so sending it again never applies it twice (server: write_safety.py).

   Final answers end the write:   2xx -> { ok: true }
                                  409 version_conflict -> { conflict: true, latest }
                                  other 4xx -> { ok: false }  (the caller undoes its change)
   Passing troubles are retried with a growing wait (backoff): no network, 5xx, 429, and
   409 request_in_progress. The write stays in the outbox meanwhile.
   Writes to the same resource go out one after another, in order (a rename, then a delete).
   After a reload, resume() sends what was left; nobody waits for those answers, so the
   screens are simply loaded again by the caller. */

export const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000, 30000];   // then 30 s each time
export const MAX_500_RETRIES = 3;

/* deps:
   store:  { list(userId) -> Promise<op[]>, put(userId, op) -> Promise, remove(userId, id) -> Promise }
   send:   (op) -> Promise<{ status, json }>   (rejects when the network fails)
   newId:  () -> string                         (random key)
   wait:   (ms) -> Promise                      (setTimeout in the app, instant in tests)
   onChange(pendingCount)                       optional */
export function createOutbox({ store, send, newId, wait, onChange }) {
  const ops = [];                 // in arrival order: { op, userId, running, settle }
  const notify = () => { if (onChange) onChange(ops.length); };

  const isFinal = (status, json) => {
    if (status >= 200 && status < 300) return true;
    if (status === 409) return !(json && json.error_code === 'request_in_progress');
    return status >= 400 && status < 500 && status !== 429;
  };
  const resultOf = (status, json) => {
    if (status >= 200 && status < 300) return { ok: true, status, json };
    if (status === 409 && json && json.error_code === 'version_conflict') return { ok: false, conflict: true, status, json, latest: json.latest };
    return { ok: false, status, json };
  };

  async function runOne(entry) {
    entry.running = true;
    let server500 = 0;
    for (let attempt = 0; ; attempt++) {
      let status = 0, json = null;
      try { ({ status, json } = await send(entry.op)); } catch (_) { status = 0; }
      if (status === 500) server500++;
      else server500 = 0;
      if (status && (isFinal(status, json) || server500 >= MAX_500_RETRIES)) {
        await store.remove(entry.userId, entry.op.id).catch(() => {});
        return resultOf(status, json);
      }
      if (entry.cancelled) return { ok: false, cancelled: true, status };
      await wait(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
      if (entry.cancelled) return { ok: false, cancelled: true, status };
    }
  }

  function pump() {
    const busy = new Set();
    for (const entry of ops) {
      const res = entry.op.resource;
      if (busy.has(res)) continue;   // an earlier write to this resource is still open
      busy.add(res);
      if (entry.running) continue;
      runOne(entry).then(result => {
        ops.splice(ops.indexOf(entry), 1);
        notify();
        entry.settle(result);
        pump();
      });
    }
  }

  function track(userId, op) {
    let settle;
    const promise = new Promise(r => { settle = r; });
    ops.push({ op, userId, running: false, cancelled: false, settle, promise });
    notify();
    pump();
    return promise;
  }

  /* op: { method, url, body?, ifMatch?, resource? }. Resolves with the final result. */
  async function submit(userId, op) {
    const full = Object.assign({ resource: op.url }, op, { id: op.id || newId(), created_at: Date.now() });
    await store.put(userId, full).catch(() => {});   // no storage: still sent, only not kept over a reload
    return track(userId, full);
  }

  /* Sends the writes a previous page load left behind. Resolves with how many there were once settled. */
  async function resume(userId) {
    let left = [];
    try { left = await store.list(userId); } catch (_) { return 0; }
    const byId = new Map(ops.map(e => [e.op.id, e.promise]));
    const settled = left.slice().sort((a, b) => a.created_at - b.created_at).map(op => byId.get(op.id) || track(userId, op));
    await Promise.all(settled);
    return left.length;
  }

  /* Log out: stop retrying (the stored writes are removed with the user's cache). */
  function stop() { ops.forEach(e => { e.cancelled = true; }); }

  return { submit, resume, stop, pending: () => ops.length };
}
