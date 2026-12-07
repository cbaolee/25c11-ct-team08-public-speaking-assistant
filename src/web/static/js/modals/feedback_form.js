/* Feedback Form: the same form sits at the end of the Guide and inside the Report Modal.
   Sending never covers the screen: only the Send button is locked with a spinner, the result is a Toast. */
import { buildReport, canSend, cleanMessage, pickAttempt, sendReport } from '../feedback.js';
import { newReportKey } from '../feedback_delivery.js';
import { openHelp } from '../help_panel.js';
import { T } from '../i18n.js';
import { CONFIG, S } from '../state.js';
import { closeModal, openModal, toast } from '../ui.js';
import { $ } from '../utils.js';

/* Ask Assistant Link: the question depends on where the Report Flag was pressed ("Sent with" text).
   First match wins; the keys are feedback.ask.<key>.note / .q in i18n.js. Help Panel: no link (already in the chat). */
const ASK_TOPICS = [
  [/^Help Panel/, null],
  [/^Script Studio › Saved Menu|^Script Reader/, 'scripts'],
  [/^Script Studio/, 'script'],
  [/^Practice › Text Picker/, 'pick'],
  [/^Practice › Voice Input/, 'record'],
  [/^Practice/, 'practice'],
  [/^Report › Component Detail/, 'score'],
  [/^Report/, 'report'],
  [/^Schedule › Day Drawer/, 'checkin'],
  [/^Schedule › /, 'plan'],
  [/^Schedule/, 'schedule'],
  [/^Home › History/, 'history'],
  [/^Home › Today/, 'checkin'],
  [/^Home › Latest/, 'report'],
  [/^Home › Report/, 'report'],
  [/^Home › /, 'charts'],
  [/^Profile/, 'profile'],
  [/^Settings/, 'settings'],
];
export function askTopic(where) {
  const hit = ASK_TOPICS.find(([re]) => re.test(where || ''));
  return hit ? hit[1] : 'app';
}

function contextLine(where) {
  return where + ' · v' + CONFIG.APP.version;
}

/* form: the <form>; screen(): the screen or popup name sent with the report;
   attach(): the items the user ticked ({ sessionId?, scriptTitle? }); onSent: runs after a send that worked */
export function setupFeedbackForm(form, screen, attach, onSent, where) {
  let pending = null;
  const msg = $('textarea', form), count = $('.fb-count', form), err = $('.ferr', form), send = $('button[type="submit"]', form);
  const sendLabel = () => T(send.getAttribute('data-t'));   // read when needed: the text is filled in after setup
  msg.maxLength = CONFIG.FEEDBACK.maxChars;
  const sync = () => { count.textContent = T('feedback.count', { n: cleanMessage(msg.value).length, max: CONFIG.FEEDBACK.maxChars }); };
  const clearError = () => { err.classList.remove('show'); msg.removeAttribute('aria-invalid'); };
  const fail = text => { err.textContent = text; err.classList.add('show'); msg.setAttribute('aria-invalid', 'true'); };
  const unlock = label => { send.disabled = false; send.classList.remove('is-loading'); send.removeAttribute('aria-busy'); send.textContent = label; };
  msg.addEventListener('input', () => { sync(); clearError(); });
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (send.disabled) return;
    const userId = S.user ? S.user.id : 'guest';
    const made = buildReport({ message: msg.value, screen: screen(), where: where ? where() : undefined, attach: attach ? attach() : {} });
    if (!made.ok) { fail(T(made.code === 'too_long' ? 'feedback.tooLong' : 'feedback.empty', { max: CONFIG.FEEDBACK.maxChars })); msg.focus(); return; }
    const gate = canSend(userId);
    if (!gate.ok) { fail(T('feedback.rateLimited', { s: gate.retryInS })); return; }
    pending = pickAttempt(pending, made.report, newReportKey);
    clearError();
    send.disabled = true; send.classList.add('is-loading'); send.setAttribute('aria-busy', 'true');
    sendReport(pending.report, userId, { key: pending.key }).then(res => {
      if (res.ok) { pending = null; unlock(sendLabel()); msg.value = ''; sync(); toast(T('feedback.sent')); if (onSent) onSent(); return; }
      if (res.code === 'rate_limited') { unlock(sendLabel()); fail(T('feedback.rateLimited', { s: res.retryInS || canSend(userId).retryInS || CONFIG.FEEDBACK.cooldownS })); return; }
      unlock(T('feedback.tryAgain'));
      fail(T(res.code === 'timeout' ? 'feedback.timeout' : 'feedback.failed'));
    });
  });
  form.fbReset = () => { pending = null; msg.value = ''; sync(); clearError(); unlock(sendLabel()); };
  sync();
}

/* ---------- Report Modal ---------- */
let modalWhere = '';
let modalAttach = {};   // what the open Report Modal can attach: { sessionId?, scriptTitle? }

/* where: "Sent with" text (screen › box); attachable: { sessionId?, scriptTitle? } the user may tick */
export function openReport(where, attachable) {
  modalWhere = where;
  modalAttach = attachable || {};
  const form = $('#fbModalForm');
  form.fbReset();
  $('#fbModalCtx').textContent = contextLine(where);
  const box = $('#fbModalAttach'), chk = $('#fbModalAttachChk');
  const what = modalAttach.sessionId ? T('feedback.attachSession') : modalAttach.scriptTitle ? T('feedback.attachScript', { title: modalAttach.scriptTitle }) : '';
  box.hidden = !what; chk.checked = false;
  $('#fbModalAttachLabel').textContent = what;
  const topic = askTopic(where);
  $('#fbAsk').hidden = !S.user || !topic;   // the Help Assistant is for signed-in users only
  if (topic) $('#fbAskNote').textContent = T('feedback.ask.' + topic + '.note');
  openModal('fbModal', { focus: '#fbModalMsg' });
}

export function initFeedbackForms() {
  // Ask the assistant: close the Report Modal, open the Help Panel (same chat as before) with a question typed in
  $('#fbAskBtn').addEventListener('click', () => {
    const topic = askTopic(modalWhere);
    closeModal('fbModal');
    openHelp({ prefill: T('feedback.ask.' + (topic || 'app') + '.q') });
  });
  setupFeedbackForm($('#guideFbForm'), () => 'guide', null, null, () => T('top.guide'));
  setupFeedbackForm($('#fbModalForm'), () => 'report_modal',
    () => ($('#fbModalAttachChk').checked ? modalAttach : {}),
    () => closeModal('fbModal'), () => modalWhere);
}

export function showGuideContext() {
  $('#guideFbCtx').textContent = contextLine(T('top.guide'));
}
