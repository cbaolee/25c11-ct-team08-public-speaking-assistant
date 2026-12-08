import { api, readJson } from './api.js';
import { HELP_ACTIONS } from './help_actions.js';
import { homeHelpBubble, liftHelpBubble, setupHelpBubble, syncHelpBubble } from './help_bubble.js';
import { T } from './i18n.js';
import { isPhone } from './mobile_ui.js';
import { CONFIG, S } from './state.js';
import { $, esc } from './utils.js';

/* ---------- Help Panel ----------
   Opens from the Help Bubble: next to it on a computer, full screen on a phone. Help Feed (the chat),
   Help Starters (3 questions while the chat is empty), Help Composer, Quota Line and New chat.
   The chat lives only in this tab's memory (never saved); POST /api/help/chat gets the last
   CONFIG.HELP.historyTurns messages. Replies name buttons as {{t:group.key}}: they are shown with the
   text of i18n.js, so a renamed button is always named right. Nav Chips come from HELP_ACTIONS. */
const STARTERS = ['help.starter1', 'help.starter2', 'help.starter3'];
const MARKER = /\{\{t:([A-Za-z0-9_.]+)\}\}/g;
const GAP = 12;
const chat = { owner: null, messages: [], quotaLeft: null, busy: false, quotaDay: null };

const panel = () => $('#helpPanel');
const isOpen = () => !panel().hidden;
const timezone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } };
const today = () => new Date().toDateString();

/* Reply text -> safe HTML: markers become the button text, everything else is escaped */
export function renderReply(text) {
  let out = '', last = 0;
  for (const m of text.matchAll(MARKER)) {
    out += esc(text.slice(last, m.index));
    const label = T(m[1]);
    out += typeof label === 'string' && label !== m[1] ? '<b class="help-ui">' + esc(label) + '</b>' : '';
    last = m.index + m[0].length;
  }
  return out + esc(text.slice(last));
}

/* A new user, or a new day (the quota resets at midnight), starts a fresh chat state */
function forCurrentUser() {
  const id = S.user ? S.user.id : null;
  if (chat.owner !== id) { chat.owner = id; chat.messages = []; chat.quotaLeft = null; }
  if (chat.quotaDay !== today()) { chat.quotaDay = today(); chat.quotaLeft = null; }
}

function paintQuota() {
  const q = $('#helpQuota');
  q.textContent = chat.quotaLeft == null ? '' : T('help.quota', { n: chat.quotaLeft, max: CONFIG.HELP.perDay });
  q.classList.toggle('none', chat.quotaLeft === 0);
}
function loadQuota() {
  api('/api/help/quota?timezone=' + encodeURIComponent(timezone() || '')).then(readJson).then(({ ok, j }) => {
    if (ok && j && Number.isInteger(j.quota_left)) { chat.quotaLeft = j.quota_left; paintQuota(); }
  }).catch(() => {});
}

function chipHtml(actions) {
  const chips = (actions || []).filter(a => HELP_ACTIONS[a]).map(a => '<button type="button" class="help-chip" data-help-act="' + esc(a) + '">' + esc(T(HELP_ACTIONS[a].label)) + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>').join('');
  return chips ? '<div class="help-chips">' + chips + '</div>' : '';
}
function messageHtml(m) {
  if (m.role === 'user') return '<div class="help-msg me"><p>' + esc(m.text) + '</p></div>';
  if (m.role === 'error') return '<div class="help-msg err" role="alert"><p>' + esc(m.text) + '</p></div>';
  const notice = m.notice ? '<p class="help-notice">' + esc(m.notice) + '</p>' : '';
  return '<div class="help-msg bot' + (m.kind === 'out_of_scope' ? ' oos' : '') + '">' + notice + '<p>' + renderReply(m.text) + '</p>' + chipHtml(m.actions) + '</div>';
}
function paintFeed() {
  const feed = $('#helpFeed');
  if (!chat.messages.length) {
    feed.innerHTML = '<div class="help-empty"><p>' + esc(T('help.hello')) + '</p><div class="help-starters">' +
      STARTERS.map(k => '<button type="button" class="help-starter" data-help-ask="' + esc(T(k)) + '">' + esc(T(k)) + '</button>').join('') + '</div></div>';
  } else {
    feed.innerHTML = chat.messages.map(messageHtml).join('') + (chat.busy ? '<div class="help-msg bot typing" aria-label="' + esc(T('help.thinking')) + '"><i></i><i></i><i></i></div>' : '');
  }
  feed.scrollTop = feed.scrollHeight;
  $('#helpNew').disabled = !chat.messages.length || chat.busy;
}
function paintComposer() {
  const input = $('#helpInput'), n = [...input.value.trim()].length;
  $('#helpSend').disabled = chat.busy || !n || n > CONFIG.HELP.maxChars;
  $('#helpCount').textContent = n > CONFIG.HELP.maxChars * 0.8 ? T('help.count', { n, max: CONFIG.HELP.maxChars }) : '';
  $('#helpCount').classList.toggle('over', n > CONFIG.HELP.maxChars);
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 120) + 'px';
  input.style.overflowY = input.scrollHeight > 120 ? 'auto' : 'hidden';
}

/* The history sent with a message: last historyTurns user and assistant messages, cut to historyMaxChars */
function historyForServer() {
  return chat.messages.filter(m => m.role === 'user' || m.role === 'bot')
    .slice(-CONFIG.HELP.historyTurns)
    .map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', text: m.text.slice(0, CONFIG.HELP.historyMaxChars) }));
}

function send(text) {
  text = (text || '').trim();
  if (!text || chat.busy) return;
  if ([...text].length > CONFIG.HELP.maxChars) return;
  const history = historyForServer();
  chat.messages.push({ role: 'user', text });
  chat.busy = true;
  $('#helpInput').value = '';
  paintComposer(); paintFeed();
  api('/api/help/chat', { method: 'POST', json: { message: text, history, timezone: timezone() } }).then(readJson).then(({ ok, status, j }) => {
    if (ok && j && typeof j.reply === 'string') {
      chat.messages.push({ role: 'bot', kind: j.kind, text: j.reply, notice: j.notice || '', actions: j.actions || [] });
      if (Number.isInteger(j.quota_left)) chat.quotaLeft = j.quota_left;
    } else if (status === 429) {
      chat.messages.push({ role: 'error', text: T('help.tooFast', { n: (j && j.retry_after_s) || 60 }) });
    } else if (j && j.error_code === 'message_too_long') {
      chat.messages.push({ role: 'error', text: T('help.tooLong', { max: CONFIG.HELP.maxChars }) });
    } else {
      chat.messages.push({ role: 'error', text: T('help.error') });
    }
  }, () => chat.messages.push({ role: 'error', text: T('help.error') })).finally(() => {
    chat.busy = false;
    paintFeed(); paintQuota(); paintComposer();
    if (isOpen() && !isPhone()) $('#helpInput').focus({ preventScroll: true });
  });
}

/* Beside the bubble, on the side with more room, kept inside the window. Phones: 2/3 of the screen wide and half
   the screen tall (the height without the keyboard, so it does not shrink when the keyboard opens). When the
   keyboard would cover part of it, the panel and the bubble move up together; they shrink only when the screen
   left above the keyboard is too short. It follows the bubble while the bubble is dragged.
   opts.home: the bubble first goes back to its saved place (open, resize, keyboard), not while it is dragged. */
let fullHeight = 0;   // window height with the keyboard closed
function placePanel(opts = {}) {
  const p = panel(), b = $('#helpBubble'), phone = isPhone();
  p.classList.toggle('phone', phone);
  const hh = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 61) + GAP;
  const kb = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--kb')) || 0;   // keyboard over the page (0 when the page itself shrinks)
  const bottom = window.innerHeight - kb - GAP;   // lowest line the panel may reach
  if (phone) {
    if (!fullHeight || !document.body.classList.contains('kb-open')) fullHeight = window.innerHeight;   // measured only while no keyboard is up
    p.style.height = Math.round(Math.min(fullHeight / 2, bottom - hh)) + 'px';
    if (opts.home) homeHelpBubble();
  } else p.style.height = '';
  const r = b.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
  let x = r.left + r.width / 2 > window.innerWidth / 2 ? r.left - w - GAP : r.right + GAP;
  if (b.dataset.edge === 'top' || b.dataset.edge === 'bottom') x = r.left + r.width / 2 - w / 2;
  let y = b.dataset.edge === 'top' ? r.bottom + GAP : b.dataset.edge === 'bottom' ? r.top - h - GAP : r.top + r.height - h;
  x = Math.min(Math.max(GAP, x), window.innerWidth - w - GAP);
  const lift = phone ? Math.max(0, y + h - bottom, b.dataset.edge === 'top' ? 0 : r.bottom - bottom) : 0;
  if (lift > 0) { y -= lift; liftHelpBubble(r.top - lift); }
  y = Math.min(Math.max(hh, y), bottom - h);
  p.style.left = x + 'px'; p.style.top = y + 'px';
}

/* opts.prefill: a question typed into the box (not sent), e.g. from the Report Modal */
export function openHelp(opts) {
  forCurrentUser();
  const p = panel();
  p.hidden = false;
  $('#helpBubble').setAttribute('aria-expanded', 'true');
  placePanel({ home: true });
  syncHelpBubble();
  paintFeed(); paintQuota(); paintComposer();
  if (chat.quotaLeft == null) loadQuota();
  requestAnimationFrame(() => p.classList.add('open'));
  const input = $('#helpInput'), prefill = opts && opts.prefill;
  if (prefill && !chat.busy) { input.value = prefill.slice(0, CONFIG.HELP.maxChars); input.dispatchEvent(new Event('input')); paintComposer(); }
  input.focus({ preventScroll: true });
  if (prefill) input.setSelectionRange(input.value.length, input.value.length);
}
export function closeHelp(focusBubble = true) {
  const p = panel();
  if (p.hidden) return;
  p.classList.remove('open');
  p.hidden = true;
  $('#helpBubble').setAttribute('aria-expanded', 'false');
  if (isPhone()) homeHelpBubble();   // down from above the keyboard
  syncHelpBubble();
  if (focusBubble && !$('#helpBubble').hidden) $('#helpBubble').focus({ preventScroll: true });
}
function toggleHelp() { if (isOpen()) closeHelp(); else openHelp(); }

export function setupHelpPanel() {
  setupHelpBubble(toggleHelp);
  $('#helpClose').addEventListener('click', () => closeHelp());
  $('#helpNew').addEventListener('click', () => { chat.messages = []; paintFeed(); $('#helpInput').focus(); });
  $('#helpComposer').addEventListener('submit', e => { e.preventDefault(); send($('#helpInput').value); });
  $('#helpInput').addEventListener('input', paintComposer);
  $('#helpInput').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send($('#helpInput').value); }
  });
  $('#helpFeed').addEventListener('click', e => {
    const ask = e.target.closest('[data-help-ask]');
    if (ask) { send(ask.getAttribute('data-help-ask')); return; }
    const chip = e.target.closest('[data-help-act]');
    const action = chip && HELP_ACTIONS[chip.getAttribute('data-help-act')];
    if (action) { closeHelp(false); action.run(); }
  });
  panel().addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeHelp(); } });
  // a click outside the panel and the bubble closes it on a computer
  document.addEventListener('pointerdown', e => {
    if (!isOpen() || isPhone() || e.target.closest('#helpPanel, #helpBubble, .mbg')) return;
    closeHelp(false);
  });
  document.addEventListener('help:moved', () => { if (isOpen()) placePanel(); });
  document.addEventListener('help:dragging', () => { if (isOpen()) placePanel(); });
  // the bubble went away (recording, log out, overlay): the panel goes too
  document.addEventListener('help:bubble', e => { if (!e.detail.allowed && isOpen()) closeHelp(false); });
  window.addEventListener('resize', () => { if (isOpen()) placePanel({ home: true }); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => setTimeout(() => { if (isOpen()) placePanel({ home: true }); }, 0));   // the on-screen keyboard opened or closed
}
