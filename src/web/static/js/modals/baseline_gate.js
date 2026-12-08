import { clearScheduleCache } from '../schedule/schedule_data.js';
import { api, readJson, storeAuth } from '../api.js';
import { hideTip } from '../charts.js';
import { T } from '../i18n.js';
import { stopAudioTest } from '../modals/settings_modal.js';
import { renderAccount, showView } from '../nav.js';
import { requireConsent, startRecorder } from '../recorder.js';
import { setStageAuth } from '../screens/landing.js';
import { EVAL_ERR, EXT_BY_MIME, clearFollowWpm, dropEval, clearPendingUnscored } from '../screens/practice.js';
import { resetBaselineAudio, resetProfileDraft } from '../screens/profile.js';
import { closeReader } from '../screens/script_reader.js';
import { clearChatHistory } from '../screens/script_studio.js';
import { revokeAudio, stopPlayback } from '../screens/report.js';
import { localCache } from '../local_cache.js';
import { stopWrites } from '../sync.js';
import { CONFIG, RENDER, S } from '../state.js';
import { closeModal, focusHeading, openModal, toast } from '../ui.js';
import { $, esc, fmtDayLong, fmtTime } from '../utils.js';

/* F1: the server decides if the Baseline Gate opens (GET /api/baseline returns null = no baseline yet).
   Resolves true only when the server said "no baseline", so a caller with openGate=false can open
   the gate later (after the loading screen). Errors resolve undefined: no gate. */
/* GET /api/baseline body (or the cached copy of it) -> S.baseline. null means "no baseline yet". */
export function applyBaseline(j) {
  S.baseline = j ? { ts: Date.parse(j.recorded_at) || Date.now(), profile: j } : null;
  S.baselineLoaded = true;
}
export function loadBaseline(openGate) {
  const user = S.user;
  return api('/api/baseline').then(readJson).then(({ ok, status, j }) => {
    if (S.user !== user || status === 401) return;
    S.baselineLoaded = true;   // also on failure, so the skeleton never stays forever
    if (!ok) { toast(T('eval.errBaselineUnavailable'), true); if (S.screen === 'profile') RENDER.profile(); return; }
    applyBaseline(j);
    localCache.savePart(user && user.id, 'baseline', j || null);
    if (S.screen === 'home' || S.screen === 'profile') RENDER[S.screen]();
    if (openGate && !S.baseline) openBaselineGate();
    return !S.baseline;
  }).catch(() => { if (S.user === user) toast(T('eval.errNet'), true); });
}

/* POST the baseline recording to /api/baseline. cb({profile}) on success, cb({msg, retry}) on any
   failure (nothing is saved on failure). retry: the audio itself was fine but did not get through
   (network, time-out, server error), so sending the same recording again can work. */
export function postBaseline(rec, cb) {
  const fd = new FormData();
  fd.append('audio', rec.blob, 'baseline' + (EXT_BY_MIME[(rec.mime || '').split(';')[0]] || '.webm'));
  const ctrl = new AbortController();
  let timedOut = false;
  const tm = setTimeout(() => { timedOut = true; ctrl.abort(); }, 60000);
  api('/api/baseline', { method: 'POST', body: fd, signal: ctrl.signal }).then(res => res.json().catch(() => null).then(j => {
    clearTimeout(tm);
    if (res.ok && j && j.status === 'insufficient_audio') { cb({ msg: T('profile.errInsufficient') }); return; }
    if (res.ok && j && j.status === 'ok') { const pr = EvaluateClient.pickBaselineProfile(j); cb(pr ? { profile: pr } : { msg: T('eval.errServer') }); return; }
    const retry = res.status >= 500 || res.status === 429 || (j && j.error_code === 'baseline_not_saved');
    if (j && j.error_code) { cb({ msg: EVAL_ERR[j.error_code] ? T('eval.' + EVAL_ERR[j.error_code]) : (j.message || T('eval.errServer')), retry }); return; }
    cb({ msg: T('eval.errServer'), retry });
  })).catch(() => { clearTimeout(tm); cb({ msg: T(timedOut ? 'eval.errTimeout' : 'eval.errNet'), retry: true }); });
}
/* postBaseline, with the recording kept in IndexedDB until the server has it: a failure that a
   retry can fix keeps it (cb gets retry: true), anything else drops it. */
export function sendBaseline(rec, cb) {
  const user = S.user;
  if (user) localCache.recordings.put(user.id, 'baseline', { blob: rec.blob, mime: rec.mime || '', dur: rec.dur ?? null });
  postBaseline(rec, r => {
    if (user && !(r.msg && r.retry)) localCache.recordings.remove(user.id, 'baseline');
    cb(r);
  });
}
/* A baseline recording a reload or a failed upload left behind, or null. */
export function pendingBaseline() {
  return S.user ? localCache.recordings.get(S.user.id, 'baseline') : Promise.resolve(null);
}
/* ---------- baseline window (opens after log in) ---------- */
export function openBaselineGate() {
  const g = S.baselineGate = { saved: false, pending: null };
  $('#baselineGateBox').classList.remove('gate-shake');   // a left-over shake would replace the opening animation
  renderGate();
  openModal('baselineGate', { lock: true, focus: '#baselineGateAgree' });
  pendingBaseline().then(rec => {   // a recording that did not get through last time: offer to send it
    if (rec && S.baselineGate === g && !g.busy && !g.saved && !S.grec) { g.pending = rec; renderGate(0, T('gate.notSent')); }
  });
}
/* Phases: idle -> recording (<-> paused) -> analysing -> saved, or back to error (message, record again).
   Only a phase change (or a new message) redraws the buttons and the status, so the ticks
   while recording move the timer and bar without restarting the animations. */
function gatePhase(g, msg) {
  if (S.grec) return S.grec.paused ? 'paused' : 'recording';
  if (g.busy) return 'analysing';
  if (g.saved) return 'saved';
  if (g.pending) return 'unsent';   // the recording is kept: Try again sends it once more
  return msg ? 'error' : 'idle';
}
function replay(el, cls) {   // restart a one-shot CSS animation; the class goes when it ends
  el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
  const done = e => { if (e.target === el) { el.classList.remove(cls); el.removeEventListener('animationend', done); } };
  el.addEventListener('animationend', done);
}
export function renderGate(sec, msg) {
  const g = S.baselineGate || {}, phase = gatePhase(g, msg);
  const s = sec === undefined && S.grec ? (g.sec || 0) : (sec || 0);   // pause / resume keep the time
  g.sec = s;
  const box = $('#baselineGateBox');
  $('#baselineGateTimer').textContent = fmtTime(s) + T('profile.timerSuffix', { t: fmtTime(CONFIG.BASELINE_SECONDS) });
  const pct = phase === 'saved' ? 100 : Math.min(100, Math.round(s / CONFIG.BASELINE_SECONDS * 100));
  $('#baselineGateBar').style.width = (phase === 'analysing' ? 100 : pct) + '%';
  $('#baselineGateBarWrap').setAttribute('aria-valuenow', String(pct));
  const key = phase + '|' + (msg || '');
  if (g.drawn === key) return;
  g.drawn = key;
  box.dataset.phase = phase;

  const ag = $('#baselineGateAgree'), out = $('#baselineGateLogout'), pz = $('#baselineGatePause'), dc = $('#baselineGateDiscard');
  const live = phase === 'recording' || phase === 'paused';
  const label = {
    idle: esc(T('gate.start')),
    error: esc(T('gate.retry')),
    unsent: esc(T('gate.sendAgain')),
    recording: '<span class="rec-dot" aria-hidden="true"></span>' + esc(T('profile.stop')),
    paused: esc(T('profile.stop')),
    analysing: '<span class="gate-spin" aria-hidden="true"></span>' + esc(T('gate.analysingBtn')),
    saved: esc(T('gate.done'))
  }[phase];
  const was = ag.dataset.label;
  ag.dataset.label = label;
  if (was !== label) ag.innerHTML = '<span class="gate-lbl">' + label + '</span>';
  ag.classList.toggle('btn-record', live); ag.classList.toggle('btn-primary', !live);
  ag.disabled = phase === 'analysing';
  ag.setAttribute('aria-busy', String(phase === 'analysing'));
  const pzWas = pz.hidden;
  pz.hidden = !live;
  pz.textContent = T(phase === 'paused' ? 'practice.resume' : 'practice.pause');
  if (pzWas && live) replay(pz, 'gate-in');
  if (dc) {
    const dcWas = dc.hidden;
    dc.hidden = !live;
    if (dcWas && live) replay(dc, 'gate-in');
  }
  out.hidden = phase === 'saved';
  out.disabled = live || phase === 'analysing';

  const st = $('#baselineGateStatus');
  if (phase === 'recording') { st.className = 'pill info'; st.textContent = T('profile.recording'); }
  else if (phase === 'paused') { st.className = 'pill'; st.textContent = T('practice.pausedNote'); }
  else if (phase === 'analysing') { st.className = 'pill info'; st.textContent = T('profile.analysing'); }
  else if (phase === 'error' || phase === 'unsent') { st.className = 'pill warn'; st.textContent = msg; }
  else if (phase === 'saved') { st.className = 'pill ok'; st.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg><span></span>'; $('span', st).textContent = T('profile.saved', { date: fmtDayLong(S.baseline.ts) }); }
  else { st.className = 'pill'; st.textContent = T('profile.none'); }
  if (phase === 'error' || phase === 'unsent') { replay(box, 'gate-shake'); return; }   // the shake alone, no fade on top
  replay(st, 'gate-pop');
  if (was !== label) replay($('.gate-lbl', ag), 'gate-swap');
  if (phase === 'saved') replay(ag, 'gate-glow');
}
export function onGatePause() {
  const r = S.grec;
  if (!r) return;
  if (r.paused) r.resume(); else r.pause();
  renderGate();
}
export function onGateDiscard() {
  const r = S.grec;
  if (!r) return;
  r.cancel();
  S.grec = null;
  renderGate(0);
  const ag = $('#baselineGateAgree');
  if (ag) ag.focus();
}
export function onGateAgree() {
  if (S.grec) { S.grec.stop(false); return; }
  if (S.baselineGate && S.baselineGate.busy) return;
  if (S.baselineGate && S.baselineGate.saved) { closeModal('baselineGate', false); focusHeading(); const cb = S.afterBaseline; S.afterBaseline = null; if (cb) cb(); return; }
  if (S.baselineGate && S.baselineGate.pending) { const rec = S.baselineGate.pending; S.baselineGate.pending = null; sendGateRecording(rec, rec.dur || 0); return; }
  requireConsent(() => {
    S.grec = startRecorder({
      lvl: $('#baselineGateLevel'), max: CONFIG.BASELINE_SECONDS, onTick: s => renderGate(s),
      onEnd: (sec, auto, rec) => {
        S.grec = null;
        const min = CONFIG.BASELINE_MIN_SECONDS;
        if (sec < min || !rec || !rec.blob) { renderGate(0, T('profile.tooShort', { n: min })); return; }
        sendGateRecording(Object.assign({}, rec, { dur: sec }), sec);
      },
      onError: code => { S.grec = null; renderGate(0, T('practice.mic' + code.charAt(0).toUpperCase() + code.slice(1))); }
    });
    renderGate(0);
  });
}
function sendGateRecording(rec, sec) {
  const g = S.baselineGate, user = S.user;
  g.busy = true; renderGate(0, T('profile.analysing'));
  sendBaseline(rec, r => {
    if (S.baselineGate !== g || S.user !== user) return;   // logged out meanwhile
    g.busy = false;
    if (!r.profile) { if (r.retry) g.pending = rec; renderGate(0, r.msg); return; }   // gate stays locked, nothing saved
    S.baseline = { ts: Date.now(), profile: r.profile }; g.saved = true; renderGate(sec); toast(T('profile.toastSaved'));
  });
}
export function logout(expired) {
  if (!expired && S.user?.id) {
    try { localStorage.removeItem('psa.schedule.ai.v1.' + S.user.id); } catch (_) {}
    try { localStorage.removeItem('psa.schedule.view.v1.' + S.user.id); } catch (_) {}
  }
  clearScheduleCache(); S.afterBaseline = null;
  stopWrites();   // unsent writes leave with the user's cache below
  localCache.clearUser(S.user && S.user.id);   // on every way out, so the next person on this browser never sees it
  if (!expired) clearChatHistory(S.user && S.user.id);   // session expiry keeps the chat for the next login
  if (!expired) api('/api/auth/logout', { method: 'POST' }).catch(() => {});   // revokes the session and deletes the refresh cookie
  storeAuth(null);
  clearFollowWpm(S.user && S.user.id);
  hideTip(); stopPlayback(); resetBaselineAudio();   // no signed URL of this user may survive for the next one
  [S.rec, S.brec, S.grec].forEach(r => { if (r) r.cancel(); });
  stopAudioTest();
  S.sessions.forEach(revokeAudio); revokeAudio(S.currentSession);
  S.rec = S.brec = S.grec = null; S.bbusy = null; S.bpending = null; S.follow = null; S.baselineGate = null; S.afterConsent = null;
  dropEval();
  closeReader(false, { clear: true });
  S.modal.slice().forEach(id => closeModal(id, false));
  clearPendingUnscored();
  S.user = null; S.profile = null; S.sessions = []; S.audio = null; S.currentSession = null; S.baseline = null; S.baselineLoaded = false; S.consent = false; S.avatar = null; S.savedScripts = null; S.savedScriptTotal = 0; S.ownSaved = null; S.readerScript = null; S.chatHistory = [];
  resetProfileDraft();
  renderAccount(); setStageAuth(false); showView('landing'); window.scrollTo(0, 0);
}
