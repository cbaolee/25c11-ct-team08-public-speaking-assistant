/* ---------- Background writes for the app (outbox.js + api.js + local_cache.js) ----------
   syncWrite() sends one write through the outbox: Idempotency-Key, If-Match, retries. The caller
   has already changed the screen (optimistic UI) and undoes it when the result is not ok.
   chooseVersion() asks which copy to keep after a 409 version_conflict. */
import { api } from './api.js';
import { T } from './i18n.js';
import { localCache } from './local_cache.js';
import { openConfirmDialog } from './modals/confirm.js';
import { createOutbox } from './outbox.js';
import { S } from './state.js';

function newKey() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}

function send(op) {
  const headers = { 'Idempotency-Key': op.id };
  if (op.ifMatch != null) headers['If-Match'] = '"' + op.ifMatch + '"';
  const opts = { method: op.method, headers };
  if (op.body !== undefined) opts.json = op.body;
  return api(op.url, opts).then(res => {
    if (res.status === 401) return { status: 0, json: null };   // signed out: api() logged out, retry stops
    return res.json().catch(() => null).then(json => ({ status: res.status, json }));
  });
}

const outbox = createOutbox({
  store: localCache.outbox,
  send,
  newId: newKey,
  wait: ms => new Promise(r => setTimeout(r, ms))
});

/* op: { method, url, body?, ifMatch?, resource? } -> Promise<{ ok, status, json, conflict?, latest? }> */
export function syncWrite(op) {
  if (!S.user) return Promise.resolve({ ok: false, status: 0, cancelled: true });
  return outbox.submit(S.user.id, op);
}

/* After log in or a reload: send what a previous page load left. Resolves with the count. */
export function resumeWrites() {
  return S.user ? outbox.resume(S.user.id) : Promise.resolve(0);
}

/* Log out: stop retrying; the stored writes leave with the user's cache. */
export function stopWrites() { outbox.stop(); }

/* 409 version_conflict: resolves 'mine' (send mine again over theirs) or 'theirs' (keep theirs). */
export function chooseVersion(what) {
  return new Promise(resolve => {
    openConfirmDialog(T('sync.conflictTitle'), T('sync.conflictMsg', { what }), T('sync.keepMine'), () => resolve('mine'),
      { primary: true, cancelLabel: T('sync.keepTheirs'), onCancel: () => resolve('theirs') });
  });
}
