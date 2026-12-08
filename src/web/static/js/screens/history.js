import { api } from '../api.js';
import { sh } from '../data.js';
import { T } from '../i18n.js';
import { localCache } from '../local_cache.js';
import { syncWrite } from '../sync.js';
import { go } from '../nav.js';
import { prefetchCoachNote, revokeAudio } from '../screens/report.js';
import { deleteButton } from './report_card.js';
import { CONFIG, RENDER, S } from '../state.js';
import { busy, toast } from '../ui.js';
import { $, esc, fmtDay, fmtDayLong, fmtTime, scored } from '../utils.js';

/* ---------- History from the server (F2): GET /api/sessions, /api/sessions/{id}, DELETE ---------- */
export const DETAIL_TTL_MS = 5 * 60 * 1000;  // signed audio URLs last signed_url_ttl_s (600 s): reload the detail before that
export const numOrNull = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/* One /api/sessions item -> the session object Home and History draw. The full report (an) loads on open. */
export function sessionFromSummary(it) {
  const c = it.components || {};
  return {
    id: it.id, ts: Date.parse(it.created_at), title: it.topic || T('history.untitled'), topicKey: null,
    sc: { status: it.status, overall: it.overall, label: it.label, flags: null, warnings: [],
      A: numOrNull(c.accuracy), F: numOrNull(c.fluency), P: numOrNull(c.pronunciation), S: numOrNull(c.semantic),
      wpm: numOrNull(it.wpm), Rst: numOrNull(it.pitch_range_st), Pclar: numOrNull(it.p_clarity) },
    an: null, dur: numOrNull(it.audio_duration_s) || 0, accent: null, compact: !!it.is_compact, remote: true, demo: false
  };
}
const sessionUrl = id => '/api/sessions/' + encodeURIComponent(id);
/* Ids deleted since this log in: a history page fetched before the DELETE must not bring one back.
   Emptied when S.user changes, so nothing carries over a log out. */
let deleted = { user: null, ids: new Set() };
function deletedIds() {
  if (deleted.user !== S.user) deleted = { user: S.user, ids: new Set() };
  return deleted.ids;
}
/* The promise settles after the first page (newest sessions first), so the App Loader waits for one
   request only. The later pages and the full scores of the latest session load in the background,
   and Home is drawn again when each one arrives. When every page is in, the list is saved to the
   local cache, and sessions drawn from the cache that the server no longer has are dropped. */
export function loadHistory() {
  const user = S.user, items = [];
  const fetchPage = cursor => api('/api/sessions?limit=' + CONFIG.HISTORY_PAGE_SIZE + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''))
    .then(r => (r.ok ? r.json() : Promise.reject(new Error('history ' + r.status))));
  const redrawHome = () => { if (S.user === user && S.screen === 'home') RENDER.home(); };
  let unsent = new Set();   // URLs of the DELETEs still waiting in the outbox (also after a reload)
  const isGone = id => deletedIds().has(id) || unsent.has(sessionUrl(id));
  // Reuse the session objects already in S.sessions, so full scores loaded earlier are kept.
  // A cached copy is replaced by the server's one, and kept until the last page only if not seen yet.
  const applyItems = isLast => {
    const byId = new Map(S.sessions.filter(s => !s.fromCache).map(s => [s.id, s]));
    const known = new Set(items.map(x => x.id));
    const others = S.sessions.filter(s => !known.has(s.id) && !(isLast && s.fromCache));   // keep sessions saved while loading
    S.sessions = items.map(x => byId.get(x.id) || sessionFromSummary(x)).concat(others).filter(s => !isGone(s.id));
  };
  const finish = () => { applyItems(true); redrawHome(); localCache.savePart(user && user.id, 'sessions', items.filter(it => !isGone(it.id))); };
  const loadRest = (cursor, pageIndex) => {
    if (!cursor || pageIndex >= CONFIG.HISTORY_MAX_PAGES) { finish(); return; }
    fetchPage(cursor).then(d => {
      if (S.user !== user) return;
      items.push.apply(items, d.items || []);
      applyItems(false); redrawHome();
      loadRest(d.next_cursor, pageIndex + 1);
    }).catch(() => { if (S.user === user) toast(T('history.loadErr'), true); });
  };
  // the outbox is read before the first page: a DELETE no longer in it is already applied on the server
  return localCache.outbox.list(user && user.id).then(ops => {
    unsent = new Set(ops.filter(op => op.method === 'DELETE').map(op => op.url));
    return fetchPage(null);
  }).then(d => {
    if (S.user !== user) return;
    items.push.apply(items, d.items || []);
    applyItems(false); redrawHome();
    const last = scored().slice(-1)[0];   // Home's "next step" advice needs the latest full scores
    if (last && !last.an) loadSessionDetail(last).then(redrawHome).catch(() => {});
    loadRest(d.next_cursor, 1);
  }).catch(() => { if (S.user === user) toast(T('history.loadErr'), true); });
}
/* Full report of a session: full result (+ signed audio URL), or a compact one rebuilt from its mistakes.
   The details come from the local cache when they are there (scores never change after saving);
   only an expired audio URL is asked again, from GET /api/sessions/{id}/audio. Otherwise
   GET /api/sessions/{id} loads them and they are cached for next time. */
export function loadSessionDetail(s) {
  if (s.an && (s.fresh || (s.detailAt && Date.now() - s.detailAt < DETAIL_TTL_MS))) return Promise.resolve(s);
  const userId = S.user && S.user.id;
  return localCache.readDetail(userId, s.id).then(cached => {
    if (!cached || !cached.detail) return loadDetailFromServer(s, userId);
    applyDetail(s, cached.detail, null);
    if (!cached.detail.has_audio) return s;
    if (cached.audio_url && Date.now() < cached.url_expires_at) { s.audioUrl = cached.audio_url; return s; }
    return api('/api/sessions/' + encodeURIComponent(s.id) + '/audio').then(r => (r.ok ? r.json() : null)).then(a => {
      if (!a || !a.url) { s.audioUrl = null; return s; }   // the report still opens, without playback
      s.audioUrl = a.url;
      localCache.saveDetail(userId, s.id, { detail: cached.detail, audio_url: a.url, url_expires_at: urlExpiresAt() });
      return s;
    }, () => { s.audioUrl = null; return s; });
  });
}
function loadDetailFromServer(s, userId) {
  return api('/api/sessions/' + encodeURIComponent(s.id)).then(r => (r.ok ? r.json() : Promise.reject(new Error('session ' + r.status)))).then(d => {
    const audioUrl = d.media_available && d.audio_url ? d.audio_url : null;
    const detail = Object.assign({}, d, { has_audio: !!audioUrl });
    delete detail.audio_url;   // the URL is stored apart, with its own expiry
    applyDetail(s, detail, audioUrl);
    localCache.saveDetail(userId, s.id, { detail, audio_url: audioUrl, url_expires_at: urlExpiresAt() });
    return s;
  });
}
// A signed URL lasts signed_url_ttl_s (600 s); it is asked again after DETAIL_TTL_MS, well before that.
const urlExpiresAt = () => Date.now() + DETAIL_TTL_MS;
function applyDetail(s, d, audioUrl) {
  const json = d.is_compact ? EvaluateClient.expandCompact(d.result, d.mistakes, d.script_snapshot) : d.result;
  const m = EvaluateClient.mapResult(json, d.script_snapshot);
  if (d.is_compact) { m.sc.nSent = null; m.sc.cosOk = null; }   // sentence checks are not kept in compact sessions
  Object.assign(s, { an: m.an, sc: m.sc, dur: m.an.dur != null ? m.an.dur : s.dur, accent: d.accent || null, compact: !!d.is_compact,
    audioUrl, script_id: d.script_id, script_snapshot: d.script_snapshot, raw: json, detailAt: Date.now() });
  if (d.topic) s.title = d.topic;
}
/* Edits of the cached 'sessions' list run one after another: "Delete all" calls deleteSession
   many times at once, and parallel read-then-save would keep only the last removal. */
let cacheEdits = Promise.resolve();
function editCachedSessions(user, edit) {
  cacheEdits = cacheEdits.then(() => localCache.readAll(user && user.id))
    // not after a log out: saving would bring back the record that was just cleared
    .then(c => (S.user === user && c && Array.isArray(c.sessions) ? localCache.savePart(user.id, 'sessions', edit(c.sessions)) : null))
    .catch(() => {});   // one failed edit must not stop the later ones
}
/* The session leaves the screen at once; the outbox sends the DELETE in the background.
   Resolves true once the server has it, false when it refused (the session is then put back,
   so the caller only has to draw Home again and say so). */
export function deleteSession(id) {
  const s = S.sessions.find(x => x.id === id);
  const user = S.user;
  deletedIds().add(id);
  let cached;   // the cached server item, put back if the DELETE is refused
  const dropCached = list => list.filter(it => it.id !== id);
  editCachedSessions(user, list => { cached = list.find(it => it.id === id); return dropCached(list); });   // a reload must not draw it again
  S.sessions = S.sessions.filter(x => x.id !== id);
  const wasCurrent = !!(S.currentSession && S.currentSession.id === id);
  if (wasCurrent) S.currentSession = null;
  return syncWrite({ method: 'DELETE', url: sessionUrl(id) }).then(result => {
    if (result.cancelled) return true;   // logged out meanwhile
    if (result.ok || result.status === 404) {   // 404: already gone
      localCache.deleteDetail(S.user && S.user.id, id);
      if (s) revokeAudio(s);
      return true;
    }
    deletedIds().delete(id);
    editCachedSessions(user, list => (cached ? dropCached(list).concat(cached) : list));
    if (s && !S.sessions.some(x => x.id === id)) S.sessions = S.sessions.concat(s).sort((a, b) => b.ts - a.ts);   // undo
    if (s && wasCurrent && !S.currentSession) S.currentSession = s;
    return false;
  });
}


/* ---------- History (bottom of Home; called from RENDER.home) ---------- */
export function renderHistory() {
  const ss = scored();
  $('#historyBody').innerHTML = ss.slice().reverse().map(s => {
    const lab = fmtDay(s.ts) + ', ' + s.title;
    // The row opens the report. On a phone the length sits next to the date and Delete takes the length's column.
    const del = deleteButton('data-del="' + s.id + '"', lab);
    return '<tr class="hist-row" data-open="' + s.id + '" tabindex="0" aria-label="' + esc(T('history.open') + ': ' + lab) + '"><td>' + esc(fmtDayLong(s.ts)) + '<span class="hist-dur-m num"> · ' + fmtTime(s.dur) + '</span></td><td>' + esc(s.title) + '</td><td class="num"><span class="hist-dur-pc">' + fmtTime(s.dur) + '</span><span class="hist-del-m">' + del + '</span></td><td class="num">' + esc(sh(s.sc.overall)) + '</td><td class="hist-del-pc">' + del + '</td></tr>';
  }).join('');
}
let opening = false;   // a second click while one report is loading is ignored
export const isOpeningReport = () => opening;   // the phone's Back counts the report as open already (back_nav.js)
export function openReport(id) {
  const s = S.sessions.find(x => x.id === id); if (!s || opening) return null;
  opening = true;
  const done = busy(T('history.opening'), 150);   // dim + loading bars while the full report downloads
  return loadSessionDetail(s).then(() => prefetchCoachNote(s))
    .then(() => { done(); S.currentSession = s; go('report'); }, () => { done(); toast(T('history.openErr'), true); })
    .finally(() => { opening = false; });
}
