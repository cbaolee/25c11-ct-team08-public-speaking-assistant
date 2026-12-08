import './i18n_vi.js';   // Vietnamese Language Pack: registered before any screen draws text
import { stashCheckinLink } from './schedule/schedule_link.js';
import { stashReportLink } from './report_link.js';
import { placeOf, savePlace } from './reload_place.js';
import { setupReports } from './screens/report_card.js';
import './state.js';
import './i18n.js';
import './data.js';
import './charts.js';
import './utils.js';
import './ui.js';
import './modals/confirm.js';
import './nav.js';
import './screens/landing.js';
import './top_bar.js';
import './api.js';
import './modals/auth_panel.js';
import './modals/baseline_gate.js';
import './screens/home.js';
import { scrollHomeDown } from './screens/home.js';
import './screens/history.js';
import './screens/script_studio.js';
import './recorder.js';
import './screens/practice.js';
import './screens/schedule.js';
import './screens/report.js';
import './screens/profile.js';
import './screens/guide.js';
import './scrollbar_tint.js';
import './modals/profile_modal.js';
import './modals/settings_modal.js';
import { api, dropOldStoredTokens, refreshAuth } from './api.js';
import { T, TOPICS, applyText } from './i18n.js';
import { localCache } from './local_cache.js';
import { applyProfile, markPasswordTouched, onAuthSubmit, openAuth, setAuthMode, showAppLoader, startSession, updateSignupButton } from './modals/auth_panel.js';
import { openResetStep } from './modals/reset_panel.js';
import { logout, onGateAgree, onGateDiscard, onGatePause } from './modals/baseline_gate.js';
import { openConfirmDialog } from './modals/confirm.js';
import { saveConsent } from './modals/profile_modal.js';
import { openSettings, setupSettings } from './modals/settings_modal.js';
import { go, moveNavPill, moveSegPills, paintAvatar, renderAccount, showView, syncHeader, syncScrollThumb } from './nav.js';
import { deleteSession, openReport } from './screens/history.js';
import { kickFollow, setStageAuth, syncHero, syncStage } from './screens/landing.js';
import { minimizeEval, cancelEval, discardPracticeReport, dropRecording, practiceAgain, recordAgainUnscored, togglePause, onSheetClick, toggleMineEdit, goStep, loadFollowWpm, onAudioFile, onFollowWpm, paintFollowWpm, pickSample, renderPractice, runEval, saveMineEdit, saveOwn, setupMineTitle, toggleMineList, selectPickerTab, toggleEvalDock, toggleRecording, updateOwnCount, useScript, userCancelEval } from './screens/practice.js';
import { closeStudioSavedMenu, confirmScriptName, onSavedListClick, paintNameCount, toggleStudioSavedMenu } from './screens/saved_scripts.js';
import { closeReader, onMenuClick, reopenLastDraft, saveEdit, setupReaderTitle, setupStudioResizer, toggleEdit, toggleMenu } from './screens/script_reader.js';
import { closeAvatarMenu, discardBaseline, listenBaseline, onBaselineAudioError, openBaselineRecorder, pauseBaseline, setupBaselinePlayer, setupProfileInline, toggleBaseline } from './screens/profile.js';
import { bindTxTips, closePartDetail, onTxClick, openDetails, openPart, seekTo, seekWord, setTxFilter, startPlayback, stopPlayback, togglePlaySpeed } from './screens/report.js';
import { fitComposer, onChatAction, onComposerFile, renderChatFile, sendChat, toggleComposerFold } from './screens/script_studio.js';
import { CONFIG, RENDER, S } from './state.js';
import { initHeroMic } from './hero_mic.js';
import { watchLineNumbers } from './line_numbers.js';
import { closeUserMenu, onUserButtonClick, setupUserMenuHover } from './top_bar.js';
import { setupNavDrawer } from './nav_drawer.js';
import { setupMobileUi } from './mobile_ui.js';
import { setupBackNav } from './back_nav.js';
import { setupHelpPanel } from './help_panel.js';
import { setupLangSwitch } from './lang_switch.js';
import { FOCUSABLE, closeModal, focusHeading, openModal, setupPwEyes, setupSelects, toast, usable, withBusy } from './ui.js';
import { $, $$, clearErr, esc, showErr } from './utils.js';

/* ---------- init / events ---------- */
/* Tunable values from app_constants.toml [web] (GET /api/config). The defaults above stay if the call fails. */
export function loadConfig() {
  return fetch('/api/config').then(r => (r.ok ? r.json() : null)).then(c => {
    if (!c) return;
    CONFIG.auth = c.auth ?? CONFIG.auth;
    CONFIG.AUTH = { maxPasswordLength: c.auth?.max_password_length ?? CONFIG.AUTH?.maxPasswordLength ?? 72 };
    const job = c.evaluate_job || {};
    CONFIG.EVAL_JOB = { pollMs: job.poll_interval_ms ?? CONFIG.EVAL_JOB.pollMs, maxWaitS: job.max_wait_s ?? CONFIG.EVAL_JOB.maxWaitS, weights: job.stage_weights ?? CONFIG.EVAL_JOB.weights, tauS: job.stt_estimate_tau_s ?? CONFIG.EVAL_JOB.tauS, closeDelayMs: job.done_close_delay_ms ?? CONFIG.EVAL_JOB.closeDelayMs, announcePct: job.announce_step_pct ?? CONFIG.EVAL_JOB.announcePct };
    CONFIG.RETENTION = { insufficientDays: (c.retention || {}).insufficient_days ?? CONFIG.RETENTION.insufficientDays };
    CONFIG.COACH = { maxFocus: (c.coach || {}).max_focus_items ?? CONFIG.COACH.maxFocus, reportWaitS: c.coach?.report_wait_s ?? 8 };
    const fb = c.feedback || {};
    CONFIG.FEEDBACK = { minChars: fb.message_min_chars ?? CONFIG.FEEDBACK.minChars, maxChars: fb.message_max_chars ?? CONFIG.FEEDBACK.maxChars, sendsPerHour: fb.sends_per_hour ?? CONFIG.FEEDBACK.sendsPerHour, cooldownS: fb.send_cooldown_s ?? CONFIG.FEEDBACK.cooldownS, timeoutMs: fb.send_timeout_ms ?? CONFIG.FEEDBACK.timeoutMs };
    const hp = c.help || {};
    CONFIG.HELP = { perDay: hp.messages_per_day ?? CONFIG.HELP.perDay, perMinute: hp.messages_per_minute ?? CONFIG.HELP.perMinute, maxChars: hp.message_max_chars ?? CONFIG.HELP.maxChars, historyTurns: hp.history_turns ?? CONFIG.HELP.historyTurns, historyMaxChars: hp.history_message_max_chars ?? CONFIG.HELP.historyMaxChars };
    const wk = c.weekly_report || {};
    CONFIG.WEEKLY = { minLastWeek: wk.min_sessions_last_week ?? CONFIG.WEEKLY.minLastWeek, maxRecent: wk.max_recent_sessions ?? CONFIG.WEEKLY.maxRecent, maxPracticeNext: wk.max_practice_next ?? CONFIG.WEEKLY.maxPracticeNext, planMax: wk.plan_max_sessions ?? CONFIG.WEEKLY.planMax, keepWeeks: wk.keep_weeks ?? CONFIG.WEEKLY.keepWeeks, pageSize: wk.page_size ?? CONFIG.WEEKLY.pageSize };
    const mo = c.monthly_report || {};
    CONFIG.MONTHLY = { keepMonths: mo.keep_months ?? CONFIG.MONTHLY.keepMonths, pageSize: mo.page_size ?? CONFIG.MONTHLY.pageSize };
    CONFIG.APP = { version: c.app_version ?? CONFIG.APP.version, env: c.app_env ?? CONFIG.APP.env };
    const retry = c.retry || {};
    CONFIG.RETRY = { minRatio: retry.sentence_min_error_ratio ?? CONFIG.RETRY.minRatio, wordMax: retry.word_max_seconds ?? CONFIG.RETRY.wordMax, sentenceMax: retry.sentence_max_seconds ?? CONFIG.RETRY.sentenceMax, clipPad: retry.clip_pad_s ?? CONFIG.RETRY.clipPad };
    CONFIG.OWN_MAX_WORDS = c.own_max_words ?? CONFIG.OWN_MAX_WORDS;
    CONFIG.MAX_AUDIO_SECONDS = c.max_audio_seconds ?? CONFIG.MAX_AUDIO_SECONDS;
    CONFIG.MAX_PARALLEL_WRITES = c.max_parallel_writes ?? CONFIG.MAX_PARALLEL_WRITES;
    CONFIG.BASELINE_SECONDS = c.baseline_seconds ?? CONFIG.BASELINE_SECONDS;
    CONFIG.BASELINE_MIN_SECONDS = c.baseline_min_seconds ?? CONFIG.BASELINE_MIN_SECONDS;
    CONFIG.SPEAKING_WPM_FOR_ESTIMATE = c.speaking_wpm_for_estimate ?? CONFIG.SPEAKING_WPM_FOR_ESTIMATE;
    CONFIG.FOLLOW_LEAD_S = c.follow_lead_s ?? CONFIG.FOLLOW_LEAD_S;
    CONFIG.FOLLOW_GAP_S = c.follow_gap_s ?? CONFIG.FOLLOW_GAP_S;
    CONFIG.HISTORY_PAGE_SIZE = c.history_page_size ?? CONFIG.HISTORY_PAGE_SIZE;
    CONFIG.HISTORY_MAX_PAGES = c.history_max_pages ?? CONFIG.HISTORY_MAX_PAGES;
    CONFIG.FOLLOW_WPM_MIN = c.follow_wpm_min ?? CONFIG.FOLLOW_WPM_MIN;
    CONFIG.FOLLOW_WPM_MAX = c.follow_wpm_max ?? CONFIG.FOLLOW_WPM_MAX;
    CONFIG.FOLLOW_WPM_MIN_CHOOSE = c.follow_wpm_min_choose ?? CONFIG.FOLLOW_WPM_MIN_CHOOSE;
    CONFIG.FOLLOW_WPM_MAX_CHOOSE = c.follow_wpm_max_choose ?? CONFIG.FOLLOW_WPM_MAX_CHOOSE;
    CONFIG.FOLLOW_WPM_STEP = c.follow_wpm_step ?? CONFIG.FOLLOW_WPM_STEP;
    CONFIG.FOLLOW_WPM_DEFAULT = c.follow_wpm_default ?? CONFIG.FOLLOW_WPM_DEFAULT;
    CONFIG.FOLLOW_AUTO_WEIGHT = c.follow_auto_weight ?? CONFIG.FOLLOW_AUTO_WEIGHT;
    CONFIG.FOLLOW_AUTO_MIN_S = c.follow_auto_min_s ?? CONFIG.FOLLOW_AUTO_MIN_S;
    CONFIG.FOLLOW_AUTO_MIN_WORDS = c.follow_auto_min_words ?? CONFIG.FOLLOW_AUTO_MIN_WORDS;
    CONFIG.FOLLOW_AUTO_MAX_AHEAD = c.follow_auto_max_ahead ?? CONFIG.FOLLOW_AUTO_MAX_AHEAD;
    CONFIG.FOLLOW_WPM_SAVE_DELAY_MS = c.follow_wpm_save_delay_ms ?? CONFIG.FOLLOW_WPM_SAVE_DELAY_MS;
    CONFIG.CHAT_HISTORY_MAX_MESSAGES = c.chat_history_max_messages ?? CONFIG.CHAT_HISTORY_MAX_MESSAGES;
    CONFIG.COMPOSER_MAX_WORDS = c.composer_max_words ?? CONFIG.COMPOSER_MAX_WORDS;
    CONFIG.COMPOSER_MAX_LINES = c.composer_max_lines ?? CONFIG.COMPOSER_MAX_LINES;
    CONFIG.SCRIPT_POLL_INTERVAL_MS = c.script_poll_interval_ms ?? CONFIG.SCRIPT_POLL_INTERVAL_MS;
    CONFIG.EVAL_DONE_NOTICE_MS = c.eval_done_notice_ms ?? 6000;
    CONFIG.MAX_SAVED_SCRIPTS = c.max_saved_scripts ?? CONFIG.MAX_SAVED_SCRIPTS;
    CONFIG.SCRIPT_TITLE_MAX_CHARS = c.script_title_max_chars ?? CONFIG.SCRIPT_TITLE_MAX_CHARS;
    CONFIG.MAX_TURN_TEXT_CHARS = c.max_turn_text_chars ?? CONFIG.MAX_TURN_TEXT_CHARS;
    CONFIG.MAX_TEXT_FILE_BYTES = c.max_text_file_bytes ?? CONFIG.MAX_TEXT_FILE_BYTES;
    CONFIG.MAX_TEXT_FILE_WORDS = c.max_text_file_words ?? CONFIG.MAX_TEXT_FILE_WORDS;
    CONFIG.ETA_BUFFER_S = c.eta_buffer_s ?? CONFIG.ETA_BUFFER_S;
    const st = c.script_telemetry || {};
    CONFIG.SCRIPT_TELEMETRY = {
      etaBufferS: st.eta_buffer_s ?? c.eta_buffer_s ?? CONFIG.SCRIPT_TELEMETRY.etaBufferS,
      chatStepDurationsS: st.chat_turn_step_durations_s ?? CONFIG.SCRIPT_TELEMETRY.chatStepDurationsS,
      generateStageDurationsS: st.generate_stage_durations_s ?? CONFIG.SCRIPT_TELEMETRY.generateStageDurationsS,
    };
    CONFIG.PART_GOOD_MIN = c.part_good_min ?? CONFIG.PART_GOOD_MIN;
  }).catch(() => {});
}
export async function syncProfileAfterAvatar(user, j) {
  if (!S.user || S.user !== user) return;
  if (Number.isInteger(j?.version) && S.profile) {
    S.profile.version = j.version;
    const c = await localCache.readAll(user.id);
    if (S.user === user && c && c.profile) {
      await localCache.savePart(user.id, 'profile', { ...c.profile, avatar_url: j.avatar_url ?? null, version: j.version });
    }
    return;
  }
  try {
    const res = await api('/api/profile');
    if (!res.ok || !S.user || S.user !== user) return;
    const p = await res.json().catch(() => null);
    if (S.user === user && p && p.id === user.id) {
      applyProfile(p);
      await localCache.savePart(user.id, 'profile', p);
      paintAvatar($('#avTop'));
      if (S.screen === 'profile' && RENDER.profile) RENDER.profile();
    }
  } catch (_) {}
}
export function init() {
  applyText();
  document.title = T('app.name');
  $$('.mbg .box').forEach(b => { b.tabIndex = -1; });
  $('#composerTopic').innerHTML = Object.keys(TOPICS).map(k => '<option value="' + k + '">' + esc(TOPICS[k]) + '</option>').join('');

  // generic delegated clicks
  document.addEventListener('click', async e => {
    const g = e.target.closest('[data-go]');
    if (g) {
      if (g.closest('#repHeadActions') && g.getAttribute('data-go') === 'practice') practiceAgain(S.currentSession).catch(console.error);
      closeUserMenu(); go(g.getAttribute('data-go'), { scrollTo: g.getAttribute('data-scroll') });   // data-scroll: open the screen at that element
      return;
    }
    if (e.target.closest('[data-back]')) { go(S.from || 'home'); return; }
    // a whole History row opens its report; its Delete button does not
    const o = !e.target.closest('[data-del]') && e.target.closest('[data-open]'); if (o) { openReport(o.getAttribute('data-open')); return; }
    const d = e.target.closest('[data-del]');
    if (d) {
      const id = d.getAttribute('data-del');
      openConfirmDialog(T('history.delT'), T('history.delD'), T('history.delOk'), () => {
        // Gone from the screen at once; put back (with a message) only if the server refuses.
        deleteSession(id).then(ok => { if (!ok) { RENDER.home(); toast(T('history.delErr'), true); } });
        RENDER.home(); toast(T('history.deleted')); focusHeading();
      });
      return;
    }
    const c = e.target.closest('[data-close]'); if (c) { const m = c.closest('.mbg'); if (m) closeModal(m.id); return; }
    if (e.target.classList && e.target.classList.contains('mbg')) { const id = e.target.id; if (!e.target._lock && id !== 'evaluatingOverlay') closeModal(id); return; }
    if (!e.target.closest('#userMenuButton')) closeUserMenu();
  });
  // keyboard: Esc, focus trap, menu arrows, tab arrows
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      const top = S.modal[S.modal.length - 1];
      if (top) { e.preventDefault(); if (top === 'evaluatingOverlay') minimizeEval(); else if (!$('#' + top)._lock) closeModal(top); return; }
      if (!$('#userMenu').hidden) { closeUserMenu(true); return; }
    }
    if (e.key === 'Tab' && S.modal.length) {
      const m = $('#' + S.modal[S.modal.length - 1]), f = $$(FOCUSABLE, m).filter(usable);
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === m.firstElementChild)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!m.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    }
    const menu = $('#userMenu');
    if (!menu.hidden && menu.contains(document.activeElement)) {
      const items = $$('[role=menuitem]', menu), i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Tab') closeUserMenu();
    }
    const tab = e.target.closest && e.target.closest('.seg [role=tab]');
    if (tab && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      const tabs = $$('[role=tab]:not([hidden])', tab.parentElement), i = tabs.indexOf(tab), nx = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      nx.focus(); nx.click();
    }
  });

  // header / landing / auth
  $('#brandBtn').onclick = () => { if (S.user) go('home'); else { setStageAuth(false); showView('landing'); window.scrollTo(0, 0); } };
  $('#hLogin').onclick = $('#lLogin').onclick = () => openAuth('in');
  $('#hSignup').onclick = $('#lCta').onclick = () => openAuth('up');
  $('#authBack').onclick = () => { setStageAuth(false); $('#lLogin').focus({ preventScroll: true }); };
  $('#authLoginTab').onclick = () => setAuthMode('in'); $('#authSignupTab').onclick = () => setAuthMode('up');
  $('#authForm').addEventListener('submit', onAuthSubmit);
  ['input', 'change'].forEach(type => $('#authForm').addEventListener(type, updateSignupButton));
  ['input', 'blur'].forEach(type => {
    $('#authPassword').addEventListener(type, () => markPasswordTouched('pw'));
    $('#authPassword2').addEventListener(type, () => markPasswordTouched('pw2'));
  });
  $('#forgotLink').onclick = openResetStep;
  setupPwEyes();
  setupSelects();
  setupUserMenuHover();
  setupNavDrawer();
  setupMobileUi();
  setupBackNav();
  setupHelpPanel();
  setupLangSwitch();
  $('#userBtn').onclick = onUserButtonClick;
  $('#userMenu').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.getAttribute('data-act'); closeUserMenu(true);
    if (a === 'profile') go('profile');
    else if (a === 'guide') go('guide');
    else if (a === 'settings') openSettings();
    else if (a === 'logout') logout();
  });

  // script
  $('#attachBtn').onclick = () => $('#composerFileInput').click();
  $('#composerFileInput').onchange = onComposerFile;
  $('#composerFile').addEventListener('click', e => { if (e.target.closest('#chatFileX')) { S.chatFile = null; renderChatFile(); $('#attachBtn').focus(); } });
  $('#composerSend').onclick = sendChat;
  $('#composerInput').addEventListener('input', fitComposer);   // grows with the text (1.5 to 5.5 lines)
  $('#composerFold').onclick = toggleComposerFold;
  window.addEventListener('resize', () => { if (S.screen === 'scriptStudio') fitComposer(); });
  fitComposer();
  $('#composerInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChat(); } });
  $('#chatFeed').addEventListener('click', onChatAction);
  $('#studioSavedButton').onclick = toggleStudioSavedMenu;
  $('#studioSavedList').addEventListener('click', e => onSavedListClick(e, 'studio'));
  $('#studioSavedMenu').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeStudioSavedMenu(true); } });
  document.addEventListener('click', e => { if (!e.target.closest('.studio-saved') && !e.target.closest('.mbg')) closeStudioSavedMenu(false); });
  // Saved Scripts dialogs
  $('#scriptNameOk').onclick = confirmScriptName;
  $('#scriptNameInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); confirmScriptName(); } });
  $('#scriptNameInput').addEventListener('input', () => { clearErr($('#scriptNameError')); $('#scriptNameInput').removeAttribute('aria-invalid'); paintNameCount(); });
  // Script Draft Canvas: edit in place, Save/Done, close/reopen toggle, resizable divider, header toolbar & compact menu
  $('#mrEdit').onclick = toggleEdit;
  $('#mrSave').onclick = saveEdit;
  $('#mrClose').onclick = () => closeReader(true);
  $('#studioDraftToggle').onclick = reopenLastDraft;
  setupReaderTitle();
  setupStudioResizer();
  $('#mrMoreButton').onclick = toggleMenu;
  $('#mrMenu').addEventListener('click', onMenuClick);
  $('#mrTools').addEventListener('click', onMenuClick);

  // practice
  $$('[data-src]').forEach(b => { b.onclick = () => selectPickerTab(b.getAttribute('data-src')); });
  $('#goScript').onclick = () => go('scriptStudio');
  $('#homeMore').onclick = scrollHomeDown;
  $('#useScript').onclick = useScript;
  loadFollowWpm(); paintFollowWpm(); $('#followWpm').addEventListener('input', onFollowWpm);
  $('#mineList').addEventListener('click', e => onSavedListClick(e, 'practice'));
  $('#mineEditSave').onclick = saveMineEdit;
  $('#mineEditCancel').onclick = toggleMineEdit;
  setupMineTitle();
  $('#mineFold').onclick = toggleMineList;
  ['#sheet', '#minePreview', '#mrBody'].forEach(id => watchLineNumbers($(id)));   // line numbers on every script text
  $('#sampleBtn').onclick = pickSample;
  $('#recPause').onclick = togglePause;
  $('#sheet').addEventListener('click', onSheetClick);
  $('#ownText').addEventListener('input', () => { updateOwnCount(); clearErr($('#ownErr')); $('#ownText').removeAttribute('aria-invalid'); renderPractice(); });
  $('#ownSave').onclick = saveOwn;
  $('#voiceRecordTab').onclick = () => { if (S.rec || S.evaluation) return; S.voiceTab = 'rec'; renderPractice(); };
  $('#voiceUploadTab').onclick = () => { if (S.rec || S.evaluation) return; S.voiceTab = 'up'; renderPractice(); };
  $('#recBtn').onclick = toggleRecording;
  $('#practiceReportAgain').onclick = () => practiceAgain().catch(console.error);
  $('#unscoredAgain').onclick = recordAgainUnscored;
  $('#returnPrepare').onclick = () => goStep(1);
  $('#recClear').onclick = () => { if (S.evaluation) return; openConfirmDialog(T('practice.discardT'), T('practice.discardD'), T('practice.discardOk'), () => { S.audio = null; dropRecording('evaluate'); renderPractice(); $('#recBtn').focus(); }); };
  $('#dropBtn').onclick = () => $('#fileIn').click();
  $('#fileIn').onchange = onAudioFile;
  $('#evalBtn').onclick = runEval;
  $('#ovCancel').onclick = userCancelEval;
  $('#ovMinimize').onclick = minimizeEval;
  $('#evDockHead').onclick = toggleEvalDock;
  $('#evDockCancel').onclick = userCancelEval;
  window.addEventListener('pagehide', () => { if (S.evaluation) cancelEval(); });
  // Reload Place: keep the screen, the open report and the scroll position for a reload of this tab
  window.addEventListener('pagehide', () => { try { savePlace(window.sessionStorage, placeOf(S, window.scrollY, Date.now())); } catch (_) {} });
  new MutationObserver(() => { if (S.evaluation && !S.evaluation.background && S.screen !== 'practice') minimizeEval(); }).observe($('#screenPractice'), { attributes: true, attributeFilter: ['class'] });
  $('#meRetry').onclick = () => { closeModal('errorDialog', false); runEval(); };

  // report
  $('#transcriptView').addEventListener('click', onTxClick);
  $('#playBtn').onclick = () => { if (S.play.on) stopPlayback(); else startPlayback(); };
  $('#seek').addEventListener('input', e => seekTo(+e.target.value / 10, false));

  // history (bottom of Home) / profile
  $('#delAll').onclick = () => openConfirmDialog(T('history.delAllT'), T('history.delAllD'), T('history.delAllOk'), () => {
    // One DELETE per session, sent in the background (at most max_parallel_writes at once).
    const ids = S.sessions.map(x => x.id);
    Promise.all(ids.map(deleteSession)).then(results => { if (results.includes(false)) { RENDER.home(); toast(T('history.delErr'), true); } });
    RENDER.home(); toast(T('history.deletedAll')); focusHeading();
  });
  $('#mcfOk').onclick = () => { const cb = S.confirmCb; S.confirmCb = null; closeModal('confirmDialog'); if (cb) cb(); };
  setupProfileInline();
  $('#avChange').onclick = () => { closeAvatarMenu(); $('#avFile').click(); };
  $('#avFile').onchange = e => {
    const f = e.target.files && e.target.files[0]; e.target.value = '';
    const user = S.user;
    if (!f || !user) return;
    const fd = new FormData(); fd.append('file', f);
    withBusy(api('/api/profile/avatar', { method: 'PUT', body: fd }).then(r => r.json().catch(() => null).then(async j => {
      if (!S.user || S.user !== user) return;
      if (!r.ok) { toast((j && j.message) || T('profile.errImage'), true); return; }
      S.avatar = j ? j.avatar_url : null; paintAvatar($('#avTop')); if (RENDER.profile) RENDER.profile();
      await syncProfileAfterAvatar(user, j);
      if (!S.user || S.user !== user) return;
      toast(T('profile.okAvatar'));
    })), T('busy.saving')).catch(() => { if (S.user && S.user === user) toast(T('profile.errAvatarSave'), true); });
  };
  $('#avRemove').onclick = () => {
    closeAvatarMenu();
    if (!S.avatar) return;
    openConfirmDialog(T('profile.removeT'), T('profile.removeD'), T('profile.removeOk'), () => {
      const user = S.user;
      if (!user) return;
      withBusy(api('/api/profile/avatar', { method: 'DELETE' }).then(r => r.json().catch(() => null).then(async j => {
        if (!S.user || S.user !== user) return;
        if (!r.ok) { toast((j && j.message) || T('profile.errAvatarRemove'), true); return; }
        S.avatar = null; paintAvatar($('#avTop')); if (RENDER.profile) RENDER.profile();
        await syncProfileAfterAvatar(user, j);
        if (!S.user || S.user !== user) return;
        toast(T('profile.okRemoved'));
      })), T('busy.saving')).catch(() => { if (S.user && S.user === user) toast(T('profile.errAvatarRemove'), true); });
    });
  };
  $('#profileBaselineStart').onclick = toggleBaseline;
  if ($('#profileBaselinePause')) $('#profileBaselinePause').onclick = pauseBaseline;
  if ($('#profileBaselineDiscard')) $('#profileBaselineDiscard').onclick = discardBaseline;
  $('#profileBaselineAgain').onclick = openBaselineRecorder;
  $('#profileBaselineListen').onclick = listenBaseline;
  $('#profileBaselineAudio').addEventListener('error', onBaselineAudioError);
  setupBaselinePlayer();

  // baseline window (after log in)
  $('#baselineGateAgree').onclick = onGateAgree;
  $('#baselineGatePause').onclick = onGatePause;
  if ($('#baselineGateDiscard')) $('#baselineGateDiscard').onclick = onGateDiscard;
  $('#baselineGateLogout').onclick = () => logout();

  // report: hover notes, score details
  bindTxTips();
  initHeroMic();   // Home: the 3D mic under the greeting
  new ResizeObserver(syncScrollThumb).observe(document.body);   // short pages: no scrollbar thumb (see nav.js)
  window.addEventListener('resize', syncScrollThumb);
  syncScrollThumb();
  $('#repScoreCard').addEventListener('click', e => {
    const partBtn = e.target.closest('[data-open-part]');
    if (partBtn) { openPart(partBtn.getAttribute('data-open-part')); return; }
    if (e.target.closest('[data-details]')) openDetails();
  });
  if ($('#repDetailBack')) $('#repDetailBack').addEventListener('click', () => closePartDetail());
  if ($('#txFilters')) $('#txFilters').addEventListener('click', e => {
    const b = e.target.closest('[data-tx-filter]');
    if (b) setTxFilter(b.getAttribute('data-tx-filter'));
  });
  if ($('#playSpeed')) $('#playSpeed').addEventListener('click', togglePlaySpeed);
  $('#mpartTabs').addEventListener('click', e => { const b = e.target.closest('[data-part]'); if (b) openPart(b.getAttribute('data-part')); });
  $('#mpartBody').addEventListener('click', e => {
    const c = e.target.closest('[data-wi]'); if (!c || !S.currentSession) return;
    const i = +c.getAttribute('data-wi');
    setTxFilter('all');
    seekWord(i);
    const el = $('#transcriptView [data-i="' + i + '"]');
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); if (el.focus) el.focus({ preventScroll: true }); }
  });

  // modals
  // Consent Modal: the locked feature runs only after the server has saved consent_recording = true
  $('#mcAllow').onclick = () => {
    const btn = $('#mcAllow');
    if (btn.disabled) return;
    btn.disabled = true;
    saveConsent(true).then(ok => {
      btn.disabled = false;
      if (!ok) { toast(T('consent.errSave'), true); return; }
      S.consent = true; closeModal('consentModal'); toast(T('consent.toastOn'));
      const cb = S.afterConsent; S.afterConsent = null; if (cb) cb();
    });
  };
  $('#mcDeny').onclick = () => { S.afterConsent = null; closeModal('consentModal'); toast(T('consent.toastDenied')); };
  setupSettings();
  setupReports();

  window.addEventListener('resize', () => { syncHeader(); syncStage(); moveNavPill(false); moveSegPills(false); moveSegPills(false, $('#lAuth')); });
  window.addEventListener('scroll', () => { syncHero(); kickFollow(); }, { passive: true });
  if (window.ResizeObserver) new ResizeObserver(syncStage).observe($('#lStage'));
  showView('landing'); renderAccount();
  // Page load: the refresh cookie (if any) gives a new access token. The loading screen stays up
  // meanwhile, so the Landing page does not flash before Home.
  dropOldStoredTokens();
  showAppLoader(true);
  try { stashCheckinLink(window.location, window.history, window.sessionStorage); } catch (_) {}
  try { stashReportLink(window.location, window.history, window.sessionStorage); } catch (_) {}
  refreshAuth().then(ok => { if (ok) startSession(false); else showAppLoader(false); }, () => showAppLoader(false));
}
if (!globalThis.__PSA_SKIP_BOOT__) loadConfig().then(init);
