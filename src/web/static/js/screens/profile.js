import { api, readJson } from '../api.js';
import { T, valueText } from '../i18n.js';
import { localCache } from '../local_cache.js';
import { applyProfile, userName } from '../modals/auth_panel.js';
import { pendingBaseline, sendBaseline } from '../modals/baseline_gate.js';
import { openConfirmDialog } from '../modals/confirm.js';
import { paintAvatar, renderAccount } from '../nav.js';
import { practiceLocked } from '../screens/practice.js';
import { fillTopicSelect } from '../screens/script_studio.js';
import { requireConsent, startRecorder } from '../recorder.js';
import { CONFIG, RENDER, S } from '../state.js';
import { chooseVersion, syncWrite } from '../sync.js';
import { closeModal, openModal, toast, withBusy } from '../ui.js';
import { $, IC, esc, fmtDayLong, fmtTime } from '../utils.js';

/* ---------- Profile (inline edit mode toggled by top-left Edit button) ---------- */
const EDIT_KEYS = ['displayName', 'gender', 'age', 'accent'];

let draft = null;
let draftUserId = null;
let editMode = false;
let ageError = false;
let profileBound = false;

function savedSnapshot() {
  const p = S.profile || {};
  return {
    displayName: p.displayName || null,
    gender: p.gender || null,
    age: p.age != null ? p.age : null,
    accent: p.accent || null,
  };
}
function dirtyKeys() {
  if (!draft || !S.user || draftUserId !== S.user.id) return [];
  const base = savedSnapshot();
  return EDIT_KEYS.filter(k => draft[k] !== base[k]);
}
export function resetProfileDraft() {
  draft = S.user ? savedSnapshot() : null;
  draftUserId = S.user ? S.user.id : null;
  editMode = false;
  ageError = false;
}
export function hasUnsavedProfileChanges() {
  if (!editMode || !S.user || !draft || draftUserId !== S.user.id) return false;
  return dirtyKeys().length > 0;
}
export function confirmDiscardProfile(onDiscard) {
  openConfirmDialog(T('profile.discardT'), T('profile.discardD'), T('profile.discardOk'), () => {
    resetProfileDraft();
    closeAvatarMenu();
    if (onDiscard) onDiscard();
  });
}
export function closeAvatarMenu() {
  const menu = $('#avMenu'), trigger = $('#avTrigger');
  if (menu) menu.hidden = true;
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}
function paintWhoHeader() {
  if (!S.user) return;
  paintAvatar($('#avBig'));
  const display = (editMode && draft && draft.displayName) || S.user.name;
  const whoName = $('#pfWhoName'), whoEmail = $('#pfWhoEmail'), trigger = $('#avTrigger'), rem = $('#avRemove');
  if (whoName) whoName.textContent = userName(display, S.user.email);
  if (whoEmail) whoEmail.textContent = S.user.email || '';
  if (trigger) {
    const label = T(S.avatar ? 'profile.photoActions' : 'profile.addPhoto');
    trigger.title = label;
    trigger.setAttribute('aria-label', label);
    trigger.setAttribute('aria-haspopup', S.avatar ? 'menu' : 'false');
  }
  if (rem) rem.disabled = !S.avatar;
}
function paintEditChrome() {
  const editBtn = $('#pfEditBtn'), bar = $('#pfSaveBar'), hint = $('#pfDirtyHint'), txt = $('#pfDirtyText'), btn = $('#pfSave');
  if (editBtn) editBtn.hidden = editMode;
  if (!bar) return;
  const changed = dirtyKeys();
  bar.hidden = !editMode;
  bar.inert = !editMode;
  if (hint) hint.hidden = changed.length === 0;
  if (txt && changed.length > 0) {
    txt.textContent = changed.length === 1 ? T('profile.unsavedOne') : T('profile.unsavedMany', { n: changed.length });
  }
  if (btn) btn.disabled = ageError || changed.length === 0;
}
function validateAgeInput(raw) {
  const s = String(raw ?? '').trim();
  if (s === '') { draft.age = null; ageError = false; return true; }
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1 || n > 120) {
    ageError = true;
    paintEditChrome();
    return false;
  }
  draft.age = n;
  ageError = false;
  return true;
}
function renderProfileRows(focusFirst = false) {
  const tbody = $('#pfSummary');
  if (!tbody || !S.user || !draft) return;
  const base = savedSnapshot(), ns = T('profile.rowNotSet');
  const rows = [
    { key: 'displayName', label: T('profile.rowName'), display: draft.displayName || userName(null, S.user.email), empty: !draft.displayName },
    { key: 'gender', label: T('profile.rowGender'), display: draft.gender ? valueText(draft.gender) : ns, empty: !draft.gender },
    { key: 'age', label: T('profile.rowAge'), display: draft.age != null ? String(draft.age) : ns, empty: draft.age == null },
    { key: 'accent', label: T('profile.rowAccent'), display: draft.accent ? valueText(draft.accent) : ns, empty: !draft.accent },
  ];
  tbody.replaceChildren();
  let firstControl = null;

  rows.forEach(r => {
    const dirty = editMode && draft[r.key] !== base[r.key];
    const tr = document.createElement('tr');
    tr.className = 'pf-edit-row' + (editMode ? ' is-editing' : '') + (dirty ? ' is-dirty' : '');
    tr.dataset.pfKey = r.key;

    const th = document.createElement('th');
    th.scope = 'row';
    th.innerHTML = '<span class="pf-lbl-wrap"><span>' + esc(r.label) + '</span>' + (dirty ? '<i class="pf-dirty-dot" aria-hidden="true"></i>' : '') + '</span>';
    tr.appendChild(th);

    const td = document.createElement('td');
    if (!editMode) {
      td.innerHTML = '<div class="pf-val-wrap"><span class="pf-val-text' + (r.empty ? ' is-empty' : '') + '">' + esc(r.display) + '</span></div>';
    } else if (r.key === 'displayName') {
      const inp = document.createElement('input');
      inp.className = 'pf-inline-input';
      inp.id = 'pfInputDisplayName';
      inp.type = 'text'; inp.maxLength = 50; inp.autocomplete = 'nickname';
      inp.placeholder = T('pm.displayNamePh');
      inp.value = draft.displayName || '';
      inp.setAttribute('aria-label', r.label);
      inp.oninput = () => {
        draft.displayName = inp.value.trim() || null;
        tr.classList.toggle('is-dirty', draft.displayName !== base.displayName);
        paintWhoHeader(); paintEditChrome();
      };
      td.appendChild(inp);
      if (!firstControl) firstControl = inp;
    } else if (r.key === 'gender') {
      const sel = document.createElement('select');
      sel.className = 'pf-inline-select';
      sel.id = 'pfInputGender';
      sel.setAttribute('aria-label', r.label);
      sel.innerHTML = '<option value="">' + esc(T('pm.genderPh')) + '</option>' + T('pm.genders').map(g => '<option value="' + esc(g) + '">' + esc(valueText(g)) + '</option>').join('');
      sel.value = draft.gender || '';
      sel.onchange = () => {
        draft.gender = sel.value || null;
        tr.classList.toggle('is-dirty', draft.gender !== base.gender);
        paintEditChrome();
      };
      td.appendChild(sel);
    } else if (r.key === 'age') {
      const inp = document.createElement('input');
      inp.className = 'pf-inline-input';
      inp.id = 'pfInputAge';
      inp.type = 'number'; inp.min = '1'; inp.max = '120'; inp.inputMode = 'numeric';
      inp.placeholder = T('pm.agePh');
      inp.value = draft.age != null ? String(draft.age) : '';
      inp.setAttribute('aria-label', r.label);
      if (ageError) inp.setAttribute('aria-invalid', 'true');
      const errEl = document.createElement('div');
      errEl.className = 'ferr pf-inline-err' + (ageError ? ' show' : '');
      errEl.setAttribute('role', 'alert');
      errEl.textContent = T('pm.errAge');
      inp.oninput = () => {
        const ok = validateAgeInput(inp.value);
        errEl.classList.toggle('show', !ok);
        inp.setAttribute('aria-invalid', String(!ok));
        tr.classList.toggle('is-dirty', ok && draft.age !== base.age);
        paintEditChrome();
      };
      td.appendChild(inp);
      td.appendChild(errEl);
    } else if (r.key === 'accent') {
      const wrap = document.createElement('div');
      wrap.className = 'pf-accent-pills';
      wrap.setAttribute('role', 'radiogroup');
      wrap.setAttribute('aria-label', r.label);
      T('pm.accents').forEach(a => {
        const b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(draft.accent === a));
        b.className = 'pf-pill-opt' + (draft.accent === a ? ' is-selected' : '');
        b.textContent = valueText(a);
        b.dataset.value = a;
        b.onclick = () => {
          draft.accent = a;
          wrap.querySelectorAll('.pf-pill-opt').forEach(btn => {
            const on = btn.dataset.value === a;
            btn.classList.toggle('is-selected', on);
            btn.setAttribute('aria-checked', String(on));
          });
          tr.classList.toggle('is-dirty', draft.accent !== base.accent);
          paintEditChrome();
        };
        wrap.appendChild(b);
      });
      td.appendChild(wrap);
    }

    tr.appendChild(td);
    tbody.appendChild(tr);
  });

  paintEditChrome();
  if (focusFirst && firstControl) setTimeout(() => { if (document.body.contains(firstControl)) firstControl.focus(); }, 0);
}
function showProfile(profile) {
  S.profile = profile;
  S.user.name = userName(profile.displayName, S.user.email);
  renderAccount();
  fillTopicSelect();
  if (RENDER[S.screen]) RENDER[S.screen]();
}
/* PATCH /api/profile with If-Match; on 409 version_conflict asks which copy to keep. */
function sendProfile(body, version, user) {
  return syncWrite({ method: 'PATCH', url: '/api/profile', body, ifMatch: version }).then(async result => {
    if (!S.user || S.user !== user) return result;
    if (result.ok && result.json) {
      if (Number.isInteger(result.json.version) && S.profile) S.profile.version = result.json.version;
      if (result.json.id === user.id) {
        await localCache.savePart(user.id, 'profile', result.json);
      } else {
        const c = await localCache.readAll(user.id);
        if (S.user === user && c && c.profile) {
          await localCache.savePart(user.id, 'profile', {
            ...c.profile,
            ...body,
            version: result.json.version ?? c.profile.version,
          });
        }
      }
    }
    if (!result.conflict || !result.latest) return result;
    return chooseVersion(T('sync.whatProfile')).then(async choice => {
      if (!S.user || S.user !== user) return result;
      if (choice === 'mine') return sendProfile(body, result.latest.version, user);
      applyProfile(result.latest);
      await localCache.savePart(user.id, 'profile', result.latest);
      showProfile(S.profile);
      toast(T('sync.theirsKept'));
      return result;
    });
  });
}
export function saveProfileInline() {
  if (!S.user || !draft || !editMode) return;
  const ageInp = $('#pfInputAge');
  if (ageInp && !validateAgeInput(ageInp.value)) {
    const err = ageInp.parentElement && ageInp.parentElement.querySelector('.pf-inline-err');
    if (err) err.classList.add('show');
    ageInp.setAttribute('aria-invalid', 'true');
    ageInp.focus();
    return;
  }
  if (!draft.accent) { toast(T('pm.errAccent'), true); return; }
  const next = { displayName: draft.displayName || null, gender: draft.gender || null, age: draft.age, accent: draft.accent };
  const user = S.user;
  const before = { profile: S.profile, name: S.user.name };
  resetProfileDraft();
  showProfile({ ...S.profile, ...next });
  toast(T('pm.saved'));
  sendProfile({ display_name: next.displayName, gender: next.gender, age: next.age, target_accent: next.accent }, before.profile && before.profile.version, user)
    .then(result => {
      if (result.ok || result.cancelled || result.conflict) return;
      if (!S.user || S.user !== user) return;
      S.profile = before.profile;
      S.user.name = before.name;
      showProfile(S.profile);
      if (result.status !== 401) toast(T('pm.saveErr'), true);
    });
}
export function setupProfileInline() {
  if (profileBound) return;
  profileBound = true;
  const trigger = $('#avTrigger'), menu = $('#avMenu'), editBtn = $('#pfEditBtn'), cancelBtn = $('#pfCancel'), saveBtn = $('#pfSave');
  if (trigger) {
    trigger.onclick = e => {
      e.stopPropagation();
      if (!S.avatar) { $('#avFile').click(); return; }
      const willOpen = menu.hidden;
      menu.hidden = !willOpen;
      trigger.setAttribute('aria-expanded', String(willOpen));
    };
  }
  document.addEventListener('click', e => {
    if (menu && !menu.hidden && !e.target.closest('#avWrap')) closeAvatarMenu();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && menu && !menu.hidden) { e.preventDefault(); closeAvatarMenu(); trigger && trigger.focus(); }
  });
  if (editBtn) {
    editBtn.onclick = () => {
      closeAvatarMenu();
      draft = savedSnapshot();
      draftUserId = S.user ? S.user.id : null;
      ageError = false;
      editMode = true;
      renderProfileRows(true);
    };
  }
  if (cancelBtn) {
    cancelBtn.onclick = () => {
      resetProfileDraft();
      paintWhoHeader();
      renderProfileRows();
    };
  }
  if (saveBtn) saveBtn.onclick = saveProfileInline;
}
RENDER.profile = function () {
  if (!S.user) return;
  if (!draft || draftUserId !== S.user.id || !editMode) {
    draft = savedSnapshot();
    draftUserId = S.user.id;
    editMode = false;
    ageError = false;
  }
  closeAvatarMenu();
  paintWhoHeader();
  const baselineCell = $('#pfBaseline');
  if (!S.baselineLoaded) baselineCell.innerHTML = '<span class="skel skel-inline" aria-hidden="true"></span>';   // still loading in the background
  else baselineCell.textContent = S.baseline ? T('profile.rowBaselineDone', { date: fmtDayLong(S.baseline.ts) }) : T('profile.none');
  baselineCell.setAttribute('aria-busy', String(!S.baselineLoaded));
  renderProfileRows();
  renderBaseline();
};
export function renderBaseline(sec, msg) {
  const rec = !!S.brec, paused = !!(S.brec && S.brec.paused);
  const s = sec === undefined && rec ? (S.brecSec || 0) : (sec || 0);
  S.brecSec = s;
  $('#profileBaselineTimer').textContent = fmtTime(s) + T('profile.timerSuffix', { t: fmtTime(CONFIG.BASELINE_SECONDS) });
  const pct = Math.min(100, Math.round(s / CONFIG.BASELINE_SECONDS * 100));
  $('#profileBaselineBar').style.width = pct + '%'; $('#profileBaselineBarWrap').setAttribute('aria-valuenow', String(pct));
  const lb = $('#profileBaselineListen');
  lb.hidden = !S.baseline; lb.disabled = rec || !!S.bbusy || !!S.blLoad;
  // the recorder window cannot be closed while it records or uploads
  const busy = rec || !!S.bbusy;
  $('#baselineRecorder')._lock = busy; $('#baselineRecorderClose').disabled = busy; $('#profileBaselineAgain').disabled = busy;
  if (!S.baseline) resetBaselineAudio();
  $('#profileBaselineStart').innerHTML = rec ? (paused ? '' : '<span class="rec-dot" aria-hidden="true"></span>') + esc(T('profile.stop')) : esc(T(S.bpending ? 'gate.sendAgain' : 'profile.start'));
  const pz = $('#profileBaselinePause'), dc = $('#profileBaselineDiscard');
  if (pz) { pz.hidden = !rec; pz.textContent = T(paused ? 'practice.resume' : 'practice.pause'); }
  if (dc) dc.hidden = !rec;
  const st = $('#profileBaselineStatus');
  if (paused) { st.className = 'pill'; st.textContent = T('practice.pausedNote'); }
  else if (rec) { st.className = 'pill info'; st.textContent = T('profile.recording'); }
  else if (msg) { st.className = 'pill warn'; st.textContent = msg; }
  else if (!S.baselineLoaded) { st.className = 'pill'; st.innerHTML = '<span class="skel skel-inline" aria-hidden="true"></span>'; }
  else if (S.baseline) { st.className = 'pill ok'; st.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg><span></span>'; $('span', st).textContent = T('profile.saved', { date: fmtDayLong(S.baseline.ts) }); }
  else { st.className = 'pill'; st.textContent = T('profile.none'); }
}
/* Baseline playback: Report-style .player bar backed by hidden <audio>; GET /api/baseline/audio returns a short-lived signed URL. */
let blPlayRate = 1, blPlayerBound = false;
function updateBaselinePlayer() {
  const a = $('#profileBaselineAudio'), btn = $('#profileBaselinePlayBtn'), seek = $('#profileBaselineSeek'), tm = $('#profileBaselinePlayTime'), sp = $('#profileBaselineSpeed');
  if (!a || !btn || !seek || !tm) return;
  const dur = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
  const t = Math.min(Number.isFinite(a.currentTime) ? a.currentTime : 0, dur || 0);
  const playing = !!a.getAttribute('src') && !a.paused && !a.ended;
  seek.max = Math.max(1, Math.round(dur * 10));
  seek.value = Math.round(t * 10);
  seek.setAttribute('aria-valuetext', fmtTime(t) + ' / ' + fmtTime(dur));
  tm.textContent = fmtTime(t) + ' / ' + fmtTime(dur);
  btn.innerHTML = playing ? IC.pause : IC.play;
  btn.setAttribute('aria-label', T(playing ? 'common.pause' : 'common.play'));
  if (sp) sp.textContent = blPlayRate === 1 ? '1x' : '0.85x';
}
export function setupBaselinePlayer() {
  if (blPlayerBound) return;
  const a = $('#profileBaselineAudio');
  if (!a) return;
  blPlayerBound = true;
  a.addEventListener('loadedmetadata', () => {
    if (!Number.isFinite(a.duration)) { a._fix = true; a.currentTime = 1e101; }
    else updateBaselinePlayer();
  });
  a.addEventListener('durationchange', updateBaselinePlayer);
  a.addEventListener('timeupdate', () => {
    if (a._fix) { a._fix = false; a.currentTime = 0; updateBaselinePlayer(); return; }
    updateBaselinePlayer();
  });
  a.addEventListener('play', updateBaselinePlayer);
  a.addEventListener('pause', updateBaselinePlayer);
  a.addEventListener('ended', updateBaselinePlayer);
  const btn = $('#profileBaselinePlayBtn'), seek = $('#profileBaselineSeek'), sp = $('#profileBaselineSpeed');
  if (btn) btn.onclick = () => {
    if (!a.getAttribute('src')) return;
    if (a.paused || a.ended) {
      if (Number.isFinite(a.duration) && a.currentTime >= a.duration - 0.05) a.currentTime = 0;
      a.playbackRate = blPlayRate;
      a.play().catch(() => updateBaselinePlayer());
    } else a.pause();
  };
  if (seek) seek.addEventListener('input', e => {
    if (!a.getAttribute('src')) return;
    a.currentTime = Math.max(0, +e.target.value / 10);
    updateBaselinePlayer();
  });
  if (sp) sp.onclick = () => {
    blPlayRate = blPlayRate === 1 ? 0.85 : 1;
    a.playbackRate = blPlayRate;
    updateBaselinePlayer();
  };
  updateBaselinePlayer();
}
export function resetBaselineAudio() {
  const a = $('#profileBaselineAudio'), p = $('#profileBaselinePlayer'), m = $('#profileBaselineListenMessage');
  if (!a) return;
  S.blTok = {}; S.blLoad = null;   // a fetch still in flight is now stale and must not set src
  blPlayRate = 1; a._fix = false;
  a.pause(); a.removeAttribute('src'); a.load(); a.hidden = true;
  if (p) p.hidden = true;
  if (m) { m.hidden = true; m.textContent = ''; }
  updateBaselinePlayer();
}
export function onBaselineAudioError() {   // expired or broken URL: drop it, the next click fetches a new one
  const a = $('#profileBaselineAudio'), p = $('#profileBaselinePlayer');
  if (!a.getAttribute('src')) return;
  a.removeAttribute('src'); a.hidden = true;
  if (p) p.hidden = true;
  $('#profileBaselineListenMessage').textContent = T('profile.errListen'); $('#profileBaselineListenMessage').hidden = false;
  updateBaselinePlayer();
}
export function listenBaseline() {
  if (S.blLoad || S.brec || S.bbusy || S.grec) return;
  setupBaselinePlayer();
  resetBaselineAudio();
  const a = $('#profileBaselineAudio'), p = $('#profileBaselinePlayer'), m = $('#profileBaselineListenMessage'), user = S.user, tok = S.blTok, lb = $('#profileBaselineListen');
  S.blLoad = tok; lb.disabled = true;
  const stale = () => S.user !== user || S.blTok !== tok || S.brec || S.bbusy || S.grec;
  const fail = k => { a.hidden = true; if (p) p.hidden = true; m.textContent = T(k); m.hidden = false; };
  m.hidden = true;
  return withBusy(api('/api/baseline/audio'), T('busy.loading')).then(readJson).then(({ ok, status, j }) => {
    if (stale() || status === 401) return;
    if (status === 404) { fail('profile.errListenNone'); return; }
    if (!ok || !j || !j.url) { fail('profile.errListen'); return; }
    a.src = j.url; a.playbackRate = blPlayRate;
    if (p) p.hidden = false;
    updateBaselinePlayer();
    a.play().catch(() => { /* autoplay blocked: the player controls stay visible */ });
  }).catch(() => { if (!stale()) fail('profile.errListen'); })
    .finally(() => { if (S.blLoad === tok) { S.blLoad = null; lb.disabled = !!S.brec || !!S.bbusy; } });
}
/* Profile > Record again: opens the Baseline Recorder. While recording is off for the account,
   the Consent Modal opens first (requireConsent). */
export function openBaselineRecorder() {
  if (S.brec || S.bbusy) return;
  requireConsent(() => {
    resetBaselineAudio();
    renderBaseline(0);
    openModal('baselineRecorder', { focus: '#profileBaselineStart' });
    pendingBaseline().then(rec => {   // a recording that did not get through last time: offer to send it
      if (rec && !S.brec && !S.bbusy && !S.bpending) { S.bpending = rec; renderBaseline(0, T('gate.notSent')); }
    });
  });
}
export function pauseBaseline() {
  const r = S.brec;
  if (!r) return;
  if (r.paused) r.resume(); else r.pause();
  renderBaseline();
}
export function discardBaseline() {
  const r = S.brec;
  if (!r) return;
  r.cancel();
  S.brec = null;
  S.brecSec = 0;
  renderBaseline(0);
  const startBtn = $('#profileBaselineStart');
  if (startBtn) startBtn.focus();
}
export function toggleBaseline() {
  if (S.brec) { S.brec.stop(false); return; }
  if (S.bbusy || practiceLocked()) return;   // no new recording while an evaluation runs in the background
  if (S.bpending) { const kept = S.bpending; S.bpending = null; sendProfileBaseline(kept, kept.dur || 0); return; }   // Try again: same recording
  {
    resetBaselineAudio();   // stop playback and drop any pending URL before the mic opens
    S.brec = startRecorder({
      lvl: $('#profileBaselineLevel'), max: CONFIG.BASELINE_SECONDS, onTick: s => renderBaseline(s),
      onEnd: (sec, auto, rec) => {
        S.brec = null;
        const min = CONFIG.BASELINE_MIN_SECONDS;
        if (sec < min || !rec || !rec.blob) { renderBaseline(0, T('profile.tooShort', { n: min })); return; }
        sendProfileBaseline(Object.assign({}, rec, { dur: sec }), sec);
      },
      onError: code => { S.brec = null; renderBaseline(0, T('practice.mic' + code.charAt(0).toUpperCase() + code.slice(1))); }
    });
    renderBaseline(0);
  }
}
/* Sends a baseline recording; a failure that a retry can fix keeps it, and Start becomes Try again. */
function sendProfileBaseline(rec, sec) {
  const tok = S.bbusy = {}, user = S.user;
  renderBaseline(0, T('profile.analysing'));
  sendBaseline(rec, r => {
    if (S.bbusy !== tok || S.user !== user) return;   // logged out meanwhile
    S.bbusy = null;
    if (!r.profile) { if (r.retry) S.bpending = rec; renderBaseline(0, r.msg); return; }   // nothing saved; an older baseline (if any) stays
    resetBaselineAudio();   // old signed URL points at the replaced file
    S.baseline = { ts: Date.now(), profile: r.profile }; renderBaseline(sec); toast(T('profile.toastSaved'));
    closeModal('baselineRecorder'); if (S.screen === 'profile') RENDER.profile();
  });
}
