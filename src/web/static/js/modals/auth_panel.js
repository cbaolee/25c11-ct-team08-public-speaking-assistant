import { takeCheckinLink } from '../schedule/schedule_link.js';
import { takeReportLink } from '../report_link.js';
import { applyWeekly, loadReports, openReportLink, resetReports, syncTimezone } from '../screens/report_card.js';
import { openScheduleLink } from '../screens/schedule.js';
import { AUTH_ERR, EMAIL_RE, MIN_PASSWORD, api, readJson, storeAuth } from '../api.js';
import { T, valueText } from '../i18n.js';
import { localCache } from '../local_cache.js';
import { resumeWrites } from '../sync.js';
import { applyBaseline, loadBaseline, openBaselineGate } from '../modals/baseline_gate.js';
import { go, moveNavPill, moveSegPills, renderAccount, showView, slideIn, syncHeader } from '../nav.js';
import { heroLightsOn } from '../screens/home.js';
import { loadHistory, openReport, sessionFromSummary } from '../screens/history.js';
import { takePlace } from '../reload_place.js';
import { setStageAuth } from '../screens/landing.js';
import { applySavedScripts, loadSavedScripts } from '../screens/saved_scripts.js';
import { applyFollowWpm, offerPendingRecording, clearPendingUnscored } from '../screens/practice.js';
import { addBubble, fillTopicSelect, renderChatFile, restoreChat } from '../screens/script_studio.js';
import { CONFIG, RENDER, S } from '../state.js';
import { toast, withBusy } from '../ui.js';
import { $, $$, clearErr, esc, showErr } from '../utils.js';

export function fillSignupForm(reset) {
  const sel = $('#signupExtraGender');
  if (!reset && sel.options.length) return;
  const p = {};
  sel.innerHTML = '<option value="">' + esc(T('pm.genderPh')) + '</option>' + T('pm.genders').map(g => '<option value="' + esc(g) + '">' + esc(valueText(g)) + '</option>').join('');
  sel.value = p.gender || '';
  $('#signupExtraDisplayName').value = ''; $('#signupExtraDisplayName').removeAttribute('aria-invalid');
  $('#signupExtraAge').value = p.age != null ? p.age : ''; $('#signupExtraAge').removeAttribute('aria-invalid');
  $('#signupExtraAccents').innerHTML = T('pm.accents').map(a => '<label><input type="radio" name="signupExtraAccent" value="' + esc(a) + '"' + (p.accent === a ? ' checked' : '') + '> ' + esc(valueText(a)) + '</label>').join('');
  ['eSuName', 'eSuAge', 'eSuAccent'].forEach(i => $('#' + i).classList.remove('show'));
  $('#signupConsent').checked = false;
  updateSignupButton();
}
const maxPassword = () => (CONFIG.AUTH && CONFIG.AUTH.maxPasswordLength) || (CONFIG.auth && CONFIG.auth.max_password_length) || (window.SignupForm && window.SignupForm.MAX_PASSWORD_LENGTH) || 72;

/* Sign up: Create account stays off until the form is valid and the recording box is ticked.
   Called on every input/change in the form (main.js) and when the mode changes. */
function isSignupFormReady() {
  const acc = $('input[name=signupExtraAccent]:checked');
  return window.SignupForm.isSignupReady({
    email: $('#authEmail').value, password: $('#authPassword').value, password2: $('#authPassword2').value,
    displayName: $('#signupExtraDisplayName').value, age: $('#signupExtraAge').value,
    accent: acc ? acc.value : null, consent: $('#signupConsent').checked,
  }, MIN_PASSWORD, maxPassword());
}
let pwTouched = false, pw2Touched = false;
export function resetPasswordNotice() {
  pwTouched = false;
  pw2Touched = false;
  updateSignupPasswordNotice();
}
export function markPasswordTouched(which) {
  if (S.authMode !== 'up') return;
  if (which === 'pw') pwTouched = true;
  if (which === 'pw2') pw2Touched = true;
  updateSignupPasswordNotice();
}
export function updateSignupPasswordNotice() {
  const box = $('#signupPwRules');
  if (!box) return;
  const max = maxPassword();
  const lenText = $('#pwRuleLenText');
  if (lenText) lenText.textContent = T('auth.pwRuleLen', { min: MIN_PASSWORD, max });
  const pwEl = $('#authPassword'), pw2El = $('#authPassword2'), pw2Err = $('#authPassword2Err');
  if (S.authMode !== 'up') {
    box.hidden = true;
    if (pw2Err) pw2Err.classList.remove('show');
    return;
  }
  box.hidden = false;
  const pw = pwEl ? pwEl.value : '', pw2 = pw2El ? pw2El.value : '';
  const st = window.SignupForm.evaluateSignupPassword(pw, pw2, MIN_PASSWORD, max, { pw: pwTouched, pw2: pw2Touched });
  box.dataset.state = st.boxState;
  const rLen = $('#pwRuleLen'), rMatch = $('#pwRuleMatch');
  if (rLen) rLen.dataset.state = st.lenState;
  if (rMatch) rMatch.dataset.state = st.matchState;
  if (pwEl) {
    if (st.lenState === 'err') pwEl.setAttribute('aria-invalid', 'true');
    else pwEl.removeAttribute('aria-invalid');
  }
  if (pw2El) {
    if (st.matchState === 'err') pw2El.setAttribute('aria-invalid', 'true');
    else pw2El.removeAttribute('aria-invalid');
  }
  if (pw2Err) {
    pw2Err.textContent = pw2 === '' && pw.length > 0 ? T('auth.errRepeat') : T('auth.errMismatch');
    pw2Err.classList.toggle('show', st.matchState === 'err');
  }
}
export function updateSignupButton() {
  if (S.authMode === 'up') updateSignupPasswordNotice();
  $('#authSubmit').disabled = !!S.authBusy || (S.authMode === 'up' && !isSignupFormReady());
}
/* Log in <-> Sign up on the open panel: the card blurs, shrinks and swipes out, the form changes while it is
   invisible (so the size jump never shows), then it swipes in from the other side. Sign up moves left, log in moves right. */
export let authSwipe = null;
export function setAuthMode(mode) {
  const a = $('#lAuth'), calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /* Log in <-> Sign up: the tab pill slides; fields that leave fade out; the card then grows or shrinks
     (width and height) to its new size while the new fields fade in. Fields shared by both stay put. */
  const extra = [$('#signupPwRules'), $('#pass2Wrap'), $('#signupExtra'), $('#signupConsentNote')], btn = $('#authSubmit');
  [a, btn].concat(extra).forEach(el => el.getAnimations().forEach(x => x.cancel()));   // a fast second click starts clean
  authSwipe = null;
  if (mode === S.authMode || !$('#lStage').classList.contains('is-auth') || calm || !a.animate) { applyAuthMode(mode); moveSegPills(false, a); return; }
  $('#authLoginTab').setAttribute('aria-selected', String(mode === 'in'));
  $('#authSignupTab').setAttribute('aria-selected', String(mode === 'up'));
  moveSegPills(true, a);   // pill starts at once
  const r0 = a.getBoundingClientRect();
  const leaving = (mode === 'in' ? extra : []).filter(el => !el.hidden).concat(btn);
  const fades = leaving.map(el => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-in', fill: 'forwards' }));
  const token = {}; authSwipe = token;
  Promise.all(fades.map(f => f.finished)).then(() => {
    if (authSwipe !== token) return;
    applyAuthMode(mode);
    fades.forEach(f => f.cancel());
    const r1 = a.getBoundingClientRect();
    moveSegPills(true, a);   // final spot in the resized card
    a.style.overflow = 'hidden';
    const grow = a.animate([{ width: r0.width + 'px', height: r0.height + 'px' }, { width: r1.width + 'px', height: r1.height + 'px' }],
      { duration: 420, easing: 'cubic-bezier(.65, 0, .35, 1)' });
    grow.onfinish = grow.oncancel = () => { a.style.overflow = ''; if (authSwipe === token) authSwipe = null; };
    (mode === 'up' ? extra : []).concat(btn).forEach(el =>
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 340, delay: 160, easing: 'ease-out', fill: 'backwards' }));
  }).catch(() => {});
}
export function applyAuthMode(mode) {
  S.authMode = mode;
  $('#authLoginTab').setAttribute('aria-selected', String(mode === 'in'));
  $('#authSignupTab').setAttribute('aria-selected', String(mode === 'up'));
  $('#authSubmit').textContent = T(mode === 'up' ? 'auth.btnSignup' : 'auth.btnLogin');
  $('#authPassword').setAttribute('autocomplete', mode === 'up' ? 'new-password' : 'current-password');
  $('#signupExtra').hidden = mode !== 'up';
  $('#signupPwRules').hidden = mode !== 'up';
  $('#pass2Wrap').hidden = mode !== 'up'; $('#authPassword2').value = ''; $('#authPassword2').removeAttribute('aria-invalid');
  $('#authPassword').removeAttribute('aria-invalid');
  pwTouched = false; pw2Touched = false;
  $('#lAuth').classList.toggle('signup', mode === 'up');
  $('#signupConsentNote').hidden = mode !== 'up';
  $('#forgotLink').hidden = mode !== 'in';
  $('#loginHint').hidden = true;
  clearErr($('#authError'));
  updateSignupPasswordNotice();
  updateSignupButton();
}
export function openAuth(mode) {
  resetOtpStep();
  fillSignupForm();
  setAuthMode(mode);
  if (S.view !== 'landing') showView('landing');
  setStageAuth(true);
  window.scrollTo(0, 0);
  $('#authEmail').focus({ preventScroll: true });
}
export function resetChat() {
  const feed = $('#chatFeed');
  feed.innerHTML = '';
  S.chatHistory = [];
  // The greeting always opens the chat. It is not stored: it is made again here, so a new display name shows.
  addBubble('ai', '<p></p>', false).querySelector('p').textContent = T('script.greeting', { name: S.user.name });
  restoreChat();   // then the latest conversation kept in localStorage, if any
  S.chatFile = null; renderChatFile(); $('#composerInput').value = ''; S.composerFolded = false; clearErr($('#composerError'));
}
export function enterApp(fresh) {
  S.texts = { mine: null, sample: null, own: null }; S.pickerTab = 'mine'; S.audio = null; S.currentSession = null; S.choosing = true;
  S.scrollPos = {}; S.scrollKey = null;   // a new log in starts every screen at the top
  renderAccount(); showView('app'); fillTopicSelect(); resetChat();
  go('home', { silent: !fresh });
}
/* How the app addresses the user: display_name, or the part of the email before "@". */
export function userName(displayName, email) {
  return (displayName || '').trim() || (email || '').split('@')[0] || 'you';
}
/* GET /api/profile -> S.user / S.profile / S.consent (the profile row is made at sign up). */
export function applyProfile(p) {
  const user = { id: p.id, email: p.email, name: userName(p.display_name, p.email) };
  // Same account (a profile reload, a conflict answer): change the object in place. Background
  // loads compare S.user with the object they started with, so a new one would drop their results.
  if (S.user?.id !== p.id) clearPendingUnscored();
  if (S.user && S.user.id === p.id) Object.assign(S.user, user); else S.user = user;
  S.profile = { displayName: p.display_name || null, gender: p.gender || null, age: p.age != null ? p.age : null, accent: p.target_accent };
  S.profile.emailReminders = p.preferences?.email_reminders !== false;
  S.profile.emailWeekly = p.preferences?.email_weekly_report === true;
  S.profile.version = Number.isInteger(p.version) ? p.version : 1;   // sent back in If-Match (profile_modal.js)
  S.consent = !!p.consent_recording;
  S.avatar = p.avatar_url || null;
  applyFollowWpm(p.preferences);
}
/* Full-screen loading screen ("Loading your practice…"): from a correct log in (or a page load whose
   refresh cookie still works) until Home is drawn with everything it needs. Checking the password
   comes before it, under the Busy Overlay ("Logging in…"), so a wrong password never shows it. */
export function showAppLoader(on, { fadeIn = false } = {}) {
  const el = $('#appLoader');
  if (on) {
    const wasHidden = el.hidden;
    el.hidden = false; el.classList.remove('out');
    el.classList.toggle('fade-in', fadeIn && wasHidden);   // fade in only when it was not already up
    return;
  }
  if (el.hidden) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.hidden = true; return; }
  el.classList.add('out');   // .out lets clicks and scrolling through while it fades
  setTimeout(() => { el.hidden = true; el.classList.remove('out', 'fade-in'); }, 400);
}
const capped = (p, ms) => {
  let t;
  return Promise.race([Promise.resolve(p).catch(() => {}), new Promise(r => { t = setTimeout(r, ms); })]).finally(() => clearTimeout(t));
};
const fontsReady = () => capped(document.fonts ? document.fonts.ready : null, 3000);

/* After log in, and on page load when the refresh cookie gave a new access token.
   Page load (F5) with a local cache for this user: Home is drawn from the cache, so the loading
   screen stays up only while the cache is read; every part then loads again in the background
   (after any pending outbox writes settle via capped(resumeWrites(), 3000)).
   Otherwise the loading screen waits only for what the first view of Home needs: the profile,
   pending outbox writes, the first page of history and the web fonts. The baseline, the saved
   script list, the later history pages and the latest full scores load in the background; their
   places show a skeleton until they arrive. The Baseline Gate (if needed) opens once the baseline
   has loaded from the server. */
export function startSession(fresh) {
  showAppLoader(true, { fadeIn: fresh });   // fresh log in: cross-fade from "Logging in…"
  const userId = S.auth && S.auth.user_id;
  const cached = fresh ? Promise.resolve(null) : localCache.readAll(userId);
  return cached.then(c => (c && c.profile ? startFromCache(c) : startFromServer(fresh)));
}
function startFromServer(fresh) {
  const fail = msg => {
    showAppLoader(false);
    if (fresh) showErr($('#authError'), msg || T('auth.errServer')); else toast(T('auth.errServer'), true);
  };
  return api('/api/profile').then(readJson).then(({ ok, status, j }) => {
    if (!ok) {
      if (status === 401) { showAppLoader(false); return; }   // sessionEnded() already ran
      if (status === 404) storeAuth(null);                     // account without a profile row: cannot continue
      fail(j && j.message);
      return;
    }
    applyProfile(j);
    localCache.savePart(S.user.id, 'profile', j);
    syncTimezone(j);
    S.sessions = []; S.baseline = null; S.baselineLoaded = false; S.savedScripts = null; resetReports();
    S.screen = null;   // no screen is drawn by the first history page; enterApp draws Home once it is in
    const user = S.user;
    // Wait for pending outbox writes (capped) so deletes/patches settle before initial GETs overwrite them.
    const baselineDone = loadBaseline(false);
    return capped(resumeWrites(), 3000).then(() => {
      if (S.user !== user) { showAppLoader(false); return; }
      loadSavedScripts(); loadReports();
      return Promise.all([capped(loadHistory(), 10000), fontsReady()]).then(() => {
        if (S.user !== user) { showAppLoader(false); return; }
        showApp(fresh, user, baselineDone);
      });
    });
  }).catch(() => fail());
}
/* Page load with a cache: draw from it, then refresh each part from the server. */
function startFromCache(c) {
  applyProfile(c.profile);
  S.sessions = (c.sessions || []).map(it => Object.assign(sessionFromSummary(it), { fromCache: true }));
  S.baseline = null; S.baselineLoaded = false;
  if ('baseline' in c) applyBaseline(c.baseline);
  S.savedScripts = null;
  if (c.scripts) applySavedScripts(c.scripts);
  resetReports();
  if ('weekly' in c) applyWeekly(c.weekly);
  S.screen = null;
  const user = S.user;
  const baselineDone = loadBaseline(false);
  capped(resumeWrites(), 3000).then(() => {
    if (S.user !== user) return;
    loadSavedScripts(); loadHistory(); refreshProfile(user); loadReports();
  });
  return fontsReady().then(() => {
    if (S.user !== user) { showAppLoader(false); return; }
    showApp(false, user, baselineDone);
  });
}
/* Background GET /api/profile after drawing from the cache: apply it and redraw what shows it. */
function refreshProfile(user) {
  api('/api/profile').then(readJson).then(({ ok, j }) => {
    if (!ok || S.user !== user || !j || j.id !== user.id) return;   // 401 already logged out
    applyProfile(j);
    localCache.savePart(j.id, 'profile', j);
    syncTimezone(j);
    renderAccount(); syncHeader();
    if (S.screen && RENDER[S.screen]) RENDER[S.screen]();
  }).catch(() => {});
}
/* Shows the app and fades the loading screen once the first view is painted. */
function showApp(fresh, user, baselineDone) {
  enterApp(fresh);
  syncHeader(); moveNavPill(false);
  // two frames: the browser has laid out and painted the final Home before the loader fades.
  // A hidden tab runs no frames, so a timer reveals it anyway.
  let shown = false;
  const reveal = () => {
    if (shown) return;
    shown = true;
    showAppLoader(false);
    const cur = $('.screen.active');
    if (cur) slideIn(cur, 1, 120);
    if (S.screen === 'home') heroLightsOn();
    if (fresh) toast(T('auth.okLogin'));
    const followLink = () => {
      let link, report; try { link = takeCheckinLink(window.sessionStorage); report = takeReportLink(window.sessionStorage); } catch (_) {}
      if (link) openScheduleLink(link);
      else if (report) openReportLink(report);
      else {
        let place = null; try { place = takePlace(window.sessionStorage, user.id, Date.now()); } catch (_) {}
        if (place) restorePlace(place);
        offerPendingRecording();
      }
    };
    // The gate needs to know whether a baseline exists, so a check-in link waits for that too.
    baselineDone.then(needGate => {
      if (S.user !== user) return;
      if (needGate === true) { S.afterBaseline = followLink; openBaselineGate(); }
      else followLink();
    });
  };
  requestAnimationFrame(() => requestAnimationFrame(reveal));
  setTimeout(reveal, 200);
}
/* After a reload: the screen (and report) shown before it, scrolled back to the same place */
function restorePlace(place) {
  const scrollBack = () => [0, 400, 1200].forEach(ms => setTimeout(() => window.scrollTo(0, place.scroll), ms));   // later parts may still be loading
  if (place.screen === 'report') {
    if (place.from && place.from !== 'home' && place.from !== 'report') go(place.from, { silent: true });   // Back from the report returns there
    const opened = openReport(place.session);
    if (opened) opened.then(() => { if (S.screen === 'report') scrollBack(); });
    return;
  }
  if (place.screen !== 'home') go(place.screen, { silent: true });
  scrollBack();
}
export function readSignupProfile() {
  const name = $('#signupExtraDisplayName').value.trim();
  const age = $('#signupExtraAge').value.trim(), acc = $('input[name=signupExtraAccent]:checked');
  const n = age === '' ? null : Number(age);
  const okAge = n === null || (Number.isInteger(n) && n >= 1 && n <= 120);
  $('#eSuName').classList.toggle('show', !name); $('#signupExtraDisplayName').setAttribute('aria-invalid', String(!name));
  $('#eSuAge').classList.toggle('show', !okAge); $('#signupExtraAge').setAttribute('aria-invalid', String(!okAge));
  $('#eSuAccent').classList.toggle('show', !acc);
  if (!name) { $('#signupExtraDisplayName').focus(); return null; }
  if (!okAge) { $('#signupExtraAge').focus(); return null; }
  if (!acc) { $('input[name=signupExtraAccent]').focus(); return null; }
  return { displayName: name, gender: $('#signupExtraGender').value || null, age: n, accent: acc.value };
}
export function onAuthSubmit(e) {
  e.preventDefault();
  if (S.authBusy) return;
  const u = $('#authEmail').value.trim().toLowerCase(), p = $('#authPassword').value, err = $('#authError'), max = maxPassword();
  $('#authEmail').setAttribute('aria-invalid', String(!u)); $('#authPassword').setAttribute('aria-invalid', String(!p));
  if (!u || !p) { showErr(err, T('auth.errEmpty')); (!u ? $('#authEmail') : $('#authPassword')).focus(); return; }
  if (!EMAIL_RE.test(u)) { showErr(err, T('auth.errEmail')); $('#authEmail').setAttribute('aria-invalid', 'true'); $('#authEmail').focus(); return; }
  if (p.length > max) { showErr(err, T('auth.errTooLong', { max })); $('#authPassword').setAttribute('aria-invalid', 'true'); $('#authPassword').focus(); return; }
  clearErr(err);
  if (S.authMode === 'up') {
    pwTouched = true; pw2Touched = true;
    updateSignupPasswordNotice();
    const p2 = $('#authPassword2').value;
    if (p.length < MIN_PASSWORD) { showErr(err, T('auth.errWeak')); $('#authPassword').setAttribute('aria-invalid', 'true'); $('#authPassword').focus(); return; }
    $('#authPassword2').setAttribute('aria-invalid', String(!p2 || p2 !== p));
    if (!p2) { showErr(err, T('auth.errRepeat')); $('#authPassword2').focus(); return; }
    if (p2 !== p) { showErr(err, T('auth.errMismatch')); $('#authPassword').setAttribute('aria-invalid', 'true'); $('#authPassword2').focus(); return; }
    const prof = readSignupProfile();
    if (!prof) return;
    if (!$('#signupConsent').checked) { showErr(err, T('auth.errConsent')); $('#signupConsent').focus(); return; }
    S.signupDraft = { email: u, password: p, profile: prof };
    finishSignup();
    return;
  }
  logIn(u, p);
}
export function setAuthBusy(on) { S.authBusy = on; updateSignupButton(); }
/* POST /api/auth/signup: creates the account and its profiles row. Recording consent is required
   (the form only sends once the box is ticked; the server answers 422 consent_required otherwise). */
export function finishSignup() {
  const d = S.signupDraft; S.signupDraft = null;
  if (!d) return;
  const err = $('#authError'), max = maxPassword();
  if (d.password.length > max) {
    showErr(err, T('auth.errTooLong', { max }));
    $('#authPassword').setAttribute('aria-invalid', 'true'); $('#authPassword').focus();
    return;
  }
  setAuthBusy(true);
  withBusy(api('/api/auth/signup', { method: 'POST', json: { email: d.email, password: d.password, display_name: d.profile.displayName, target_accent: d.profile.accent, age: d.profile.age, gender: d.profile.gender, consent_recording: true } }), T('busy.signingUp'))
    .then(readJson).then(({ ok, status, j }) => {
      setAuthBusy(false);
      const code = j && j.error_code;
      if (!ok) {
        const tooLong = window.SignupForm && window.SignupForm.isPasswordTooLongError(status, j);
        showErr(err, tooLong ? T('auth.errTooLong', { max }) : AUTH_ERR[code] ? T(AUTH_ERR[code]) : (j && j.message) || T('auth.errServer'));
        if (code === 'email_taken' || code === 'invalid_email') { $('#authEmail').setAttribute('aria-invalid', 'true'); $('#authEmail').focus(); }
        else if (tooLong || code === 'weak_password') { $('#authPassword').setAttribute('aria-invalid', 'true'); $('#authPassword').focus(); }
        return;
      }
      if (j && j.verification_required === true) {
        $('#authPassword').value = ''; $('#authPassword2').value = '';
        openOtpStep(d.email, { from: 'up', draft: d });   // the form goes with the code: a repeat sign-up keeps its new password
        return;
      }
      $('#authPassword').value = ''; $('#authPassword').removeAttribute('aria-invalid'); $('#authEmail').removeAttribute('aria-invalid');
      fillSignupForm(true);
      setAuthMode('in');
      $('#authEmail').value = d.email;
      $('#loginHint').textContent = T('auth.hintSignedUp'); $('#loginHint').hidden = false;
      toast(T('auth.okSignup'));
      $('#authPassword').focus();
    }).catch(() => { setAuthBusy(false); showErr(err, T('auth.errServer')); });
}
/* POST /api/auth/login, keep the tokens, then load the profile and enter the app. */
export function logIn(email, password) {
  const err = $('#authError'), max = maxPassword();
  if (password.length > max) {
    showErr(err, T('auth.errTooLong', { max }));
    $('#authPassword').setAttribute('aria-invalid', 'true'); $('#authPassword').focus();
    return;
  }
  setAuthBusy(true);
  // Step 1, "Logging in…": the account and password are checked. Step 2, the App Loader
  // ("Loading your practice…"), comes only once they are right (startSession).
  const checking = fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  withBusy(checking, T('busy.signingIn'), 0)
    .then(readJson).then(({ ok, status, j }) => {
      if (!ok) {
        setAuthBusy(false);
        const code = j && j.error_code;
        if (code === 'email_not_confirmed') {
          $('#authPassword').value = '';
          openOtpStep(email, { from: 'in', resend: true });
          return;
        }
        const tooLong = window.SignupForm && window.SignupForm.isPasswordTooLongError(status, j);
        showErr(err, tooLong ? T('auth.errTooLong', { max }) : AUTH_ERR[code] ? T(AUTH_ERR[code]) : (j && j.message) || T('auth.errServer'));
        $('#authPassword').setAttribute('aria-invalid', 'true'); $('#authPassword').focus();
        return;
      }
      $('#authPassword').value = '';
      storeAuth(j);
      return startSession(true).finally(() => setAuthBusy(false));
    }).catch(() => { setAuthBusy(false); showAppLoader(false); showErr(err, T('auth.errServer')); });
}


const OTP_ERR = { otp_invalid: 'auth.errOtpInvalid', otp_expired: 'auth.errOtpExpired', rate_limited: 'auth.errRateLimited', invalid_email: 'auth.errEmail' };
let otp = null, otpMotion = null, otpBusy = false, otpInitialized = false;
const otpConfig = () => ({ otp_length: CONFIG.auth?.otp_length ?? 6, resend_cooldown_s: CONFIG.auth?.resend_cooldown_s ?? 60, unconfirmed_ttl_min: CONFIG.auth?.unconfirmed_ttl_min ?? 60 });

export function morphAuthCard(leavingEls, apply, enteringEls) {
  const a = $('#lAuth');
  otpMotion = null;
  [a, ...leavingEls, ...enteringEls].forEach(el => el.getAnimations().forEach(animation => animation.cancel()));
  a.style.overflow = '';
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !a.animate || !$('#lStage').classList.contains('is-auth')) {
    apply(); return Promise.resolve();
  }
  const token = {}; otpMotion = token;
  const r0 = a.getBoundingClientRect();
  const fades = leavingEls.map(el => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-in', fill: 'forwards' }));
  return Promise.all(fades.map(f => f.finished)).then(() => {
    if (otpMotion !== token) return;
    apply(); fades.forEach(f => f.cancel());
    const r1 = a.getBoundingClientRect();
    a.style.overflow = 'hidden';
    const grow = a.animate([{ width: r0.width + 'px', height: r0.height + 'px' }, { width: r1.width + 'px', height: r1.height + 'px' }], { duration: 420, easing: 'cubic-bezier(.65, 0, .35, 1)' });
    enteringEls.forEach(el => el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 340, delay: 160, easing: 'ease-out', fill: 'backwards' }));
    return grow.finished.then(() => { if (otpMotion === token) { a.style.overflow = ''; otpMotion = null; } });
  }).catch(() => {});
}
function resetOtpStep() {
  if (otp) clearInterval(otp.timer);
  otp = null; otpMotion = null; otpBusy = false;
  const a = $('#lAuth');
  [a, a.querySelector('.seg'), $('#authForm'), $('#otpStep')].forEach(el => el.getAnimations().forEach(animation => animation.cancel()));
  [$('#resetStep')].forEach(el => el.getAnimations().forEach(animation => animation.cancel()));
  a.style.overflow = ''; a.querySelector('.seg').hidden = false; $('#authForm').hidden = false; $('#otpStep').hidden = true; $('#resetStep').hidden = true;
  $('#otpVerify').disabled = false; $('#otpVerify').removeAttribute('aria-busy');
}
function updateOtpCountdown() {
  if (!otp) return;
  const left = window.OtpUtils.cooldownLeft(otp.sentAt, Date.now(), otpConfig().resend_cooldown_s), button = $('#otpResend');
  button.disabled = left > 0;
  button.textContent = left ? T('auth.otpResendIn', { t: window.OtpUtils.formatCountdown(left) }) : T('auth.otpResend');
  if (!left && otp.timer) { clearInterval(otp.timer); otp.timer = null; }
}
function startOtpCountdown() {
  if (!otp) return;
  clearInterval(otp.timer); otp.timer = null; updateOtpCountdown();
  if (otp && window.OtpUtils.cooldownLeft(otp.sentAt, Date.now(), otpConfig().resend_cooldown_s) > 0) otp.timer = setInterval(updateOtpCountdown, 1000);
}
function openOtpStep(email, { from, resend, draft }) {
  initOtp();
  if (otp) clearInterval(otp.timer);
  otp = { email, from, draft: draft || null, sentAt: resend ? null : Date.now(), timer: null };
  const current = otp, n = otpConfig().otp_length, input = $('#otpCode'), step = $('#otpStep'), a = $('#lAuth');
  $('#otpSentTo').textContent = T(from === 'in' ? 'auth.otpSentLogin' : 'auth.otpSent', { n, email });
  $('#otpExpiry').textContent = T('auth.otpExpiry', { n: otpConfig().unconfirmed_ttl_min });
  $('#otpBack').textContent = T(from === 'up' ? 'auth.otpChangeEmail' : 'auth.otpBackLogin');   // purge: ADR-011, SQL 0009
  input.maxLength = n; input.style.setProperty('--otp-len', n); input.value = ''; input.removeAttribute('aria-invalid');
  clearErr($('#otpError')); $('#otpHint').hidden = true; $('#otpHint').textContent = '';
  startOtpCountdown();
  morphAuthCard([a.querySelector('.seg'), $('#authForm')], () => { a.querySelector('.seg').hidden = true; $('#authForm').hidden = true; step.hidden = false; }, [step]).then(() => { if (otp === current) input.focus(); });
  if (resend) resendOtp(true);
}
function closeOtpStep(mode) {
  const current = otp, a = $('#lAuth');
  if (current) clearInterval(current.timer);
  otp = null;
  return morphAuthCard([$('#otpStep')], () => {
    $('#otpStep').hidden = true; a.querySelector('.seg').hidden = false; $('#authForm').hidden = false;
    moveSegPills(false, a);
    if (S.authMode !== mode) applyAuthMode(mode);
  }, [a.querySelector('.seg'), $('#authForm')]).then(() => { if (!otp) moveSegPills(false, a); });
}
async function resendOtp(auto = false) {
  const current = otp, button = $('#otpResend');
  if (!current || button.disabled || otpBusy) return;
  $('#otpHint').hidden = true; $('#otpHint').textContent = ''; clearErr($('#otpError'));
  button.disabled = true; button.textContent = T('auth.otpResending');
  try {
    const { ok, status } = await readJson(await fetch('/api/auth/resend-otp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: current.email }) }));
    if (otp !== current) return;
    if (ok) { $('#otpHint').hidden = false; requestAnimationFrame(() => { $('#otpHint').textContent = T('auth.otpResent'); }); current.sentAt = Date.now(); startOtpCountdown(); $('#otpCode').focus(); }
    else if (status === 429) { if (auto !== true) showErr($('#otpError'), T('auth.errRateLimited')); current.sentAt = Date.now(); startOtpCountdown(); $('#otpCode').focus(); }
    else { showErr($('#otpError'), T('auth.errServer')); button.disabled = false; button.textContent = T('auth.otpResend'); }
  } catch (_) { if (otp === current) { showErr($('#otpError'), T('auth.errServer')); button.disabled = false; button.textContent = T('auth.otpResend'); } }
}
async function submitOtp(e) {
  e.preventDefault();
  if (!otp || otpBusy) return;
  const current = otp, input = $('#otpCode'), n = otpConfig().otp_length, error = $('#otpError'), button = $('#otpVerify');
  if (!window.OtpUtils.isCompleteOtp(input.value, n)) { showErr(error, T('auth.errOtpFormat', { n })); input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
  otpBusy = true; button.disabled = true; button.setAttribute('aria-busy', 'true'); clearErr(error);
  try {
    /* From Sign up the latest form goes with the code (ADR-010 D3, amended): signing up again with an email that is
       not confirmed yet keeps the first password otherwise. The server applies it only after the code is accepted. */
    const body = { email: current.email, token: input.value }, d = current.draft;
    if (d) Object.assign(body, { password: d.password, profile: { display_name: d.profile.displayName, target_accent: d.profile.accent, age: d.profile.age, gender: d.profile.gender, consent_recording: true } });
    const { ok, status, j } = await readJson(await withBusy(fetch('/api/auth/verify-otp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), T('busy.verifying')));
    if (otp !== current) return;
    if (ok) {
      if (current.from === 'up') fillSignupForm(true);
      await closeOtpStep('in');
      if (otp) return;
      $('#authEmail').value = current.email; $('#authPassword').value = ''; $('#authPassword2').value = '';
      $('#loginHint').textContent = T(j && j.password_updated === false ? 'auth.hintVerifiedOldPassword' : 'auth.hintVerified'); $('#loginHint').hidden = false;
      toast(T('auth.okVerified')); $('#authPassword').focus();
    } else {
      const code = j && j.error_code;
      const tooLong = window.SignupForm && window.SignupForm.isPasswordTooLongError(status, j);
      showErr(error, tooLong ? T('auth.errTooLong', { max: maxPassword() }) : OTP_ERR[code] ? T(OTP_ERR[code]) : (j && j.message) || T('auth.errServer'));
      input.setAttribute('aria-invalid', 'true'); input.focus(); input.select();
    }
  } catch (_) { if (otp === current) { showErr(error, T('auth.errServer')); input.setAttribute('aria-invalid', 'true'); input.focus(); input.select(); } }
  finally { otpBusy = false; button.disabled = false; button.removeAttribute('aria-busy'); }
}
function initOtp() {
  if (otpInitialized) return;
  otpInitialized = true;
  const input = $('#otpCode');
  input.addEventListener('input', () => { input.value = window.OtpUtils.normalizeOtp(input.value, otpConfig().otp_length); input.removeAttribute('aria-invalid'); clearErr($('#otpError')); });
  input.addEventListener('paste', e => {
    e.preventDefault();
    const value = input.value.slice(0, input.selectionStart) + e.clipboardData.getData('text') + input.value.slice(input.selectionEnd);
    input.value = window.OtpUtils.normalizeOtp(value, otpConfig().otp_length); input.removeAttribute('aria-invalid'); clearErr($('#otpError'));
  });
  $('#otpForm').addEventListener('submit', submitOtp);
  $('#otpResend').addEventListener('click', () => resendOtp(false));
  /* From Sign up: "Wrong email? Change it" goes back to the filled form (passwords too, from the draft)
     with the email selected. The unconfirmed account of the wrong email is deleted by itself (SQL 0009).
     From Log in: back to the Log in form. */
  $('#otpBack').addEventListener('click', () => {
    if (!otp || otpBusy) return;
    const mode = otp.from, d = otp.draft;
    $('#authPassword').value = d ? d.password : ''; $('#authPassword2').value = d ? d.password : '';
    closeOtpStep(mode).then(() => {
      if (otp) return;
      updateSignupButton();
      $('#authEmail').focus(); $('#authEmail').select();
    });
  });
}
