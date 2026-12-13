import { api, readJson } from '../api.js';
import { T, TOPICS } from '../i18n.js';
import { paintAvatar } from '../nav.js';
import { openSafetyAlert, saveScriptAs } from '../screens/saved_scripts.js';
import { closeReader, openReader, runScriptAction, setReaderUpdating, syncDraftMeta } from '../screens/script_reader.js';
import {
  canTriggerGenerateKeyword,
  classifyRegenerateInput,
  composerActionState,
  formatReplyMarkup,
  formatRetryWait,
  normalizeTelemetrySteps,
  parseRestoredChatSession,
  parseRetryAfterS,
  pickCooldownReply,
  pickScriptTitle,
  rateLimitScope,
  rateLimitTextKey,
  regenerateFeedback,
  secondsLeft,
  shouldShowGenerateButton,
  validateMeaningfulText,
  validateTurnText,
} from '../screens/script_studio_state.js';
import { CONFIG, RENDER, S } from '../state.js';
import { calmMotion, openModal, popIn, toast } from '../ui.js';
import { $, $$, IC, clearErr, esc, showErr, wordsOf } from '../utils.js';

/* ---------- Chat constants (Issue #58) ---------- */
const POLL_MAX_MS = 5 * 60 * 1000;                                     // stop polling after about 5 minutes
/* Read at call time: CONFIG is filled from GET /api/config after the modules load. */
const pollIntervalMs = () => Number(CONFIG.SCRIPT_POLL_INTERVAL_MS) || 650;   // gap between two GET /api/generate-script/{id} polls
const FALLBACK_USER_NAME = 'you';                                      // same fallback as userName() in auth_panel.js
/* Error code -> message group. In the contract (contracts.py, Brief 5.7): invalid_document, no_text_layer,
   content_rejected (422), rate_limited (429), generation_unavailable (503). moderation_unavailable (503) is raised by
   moderation.py / ADR-006 but is not in the contract list. job_not_found IS in the code (src/app/main.py:640, 404
   {"error_code": "job_not_found"}) but not in the Member 2 contract; it is NOT mapped to 'session' on purpose: a lost
   job is not an expired chat, and resetting would wipe scripts that are not saved yet (it shows the generic error
   bubble with a retry button instead). GUESSES for the chat endpoint, not confirmed by its owner:
   session_not_found (today only the evaluation sessions return {"error": "session_not_found"}), a bare HTTP 429
   without a code, a bare HTTP 503 without a code, and rate_limited / moderation_unavailable / generation_unavailable
   on the chat route. The parser codes unsupported_file_type, file_too_large, file_too_small, invalid_text_encoding and
   text_too_long come from DocumentParserError in the Member 1 brief; no document says which HTTP status or response body
   carries them, so the error_code is read first (GUESS: they reach the chat routes as error_code). */
const ERR_KIND = { invalid_document: 'file', no_text_layer: 'file', unsupported_file_type: 'file', file_too_large: 'file', too_large: 'file', file_too_small: 'file',
  invalid_text_encoding: 'file', invalid_text_file: 'file', empty_file: 'file', empty_document: 'file', text_too_long: 'file',
  gibberish_input: 'gibberish', category_mismatch: 'category',
  content_rejected: 'blocked', session_not_found: 'session',
  rate_limited: 'rate', moderation_unavailable: 'moderation', generation_unavailable: 'generation', net: 'net' };
const ERR_TEXT = { rate: 'script.errRate', moderation: 'script.errModeration', net: 'eval.errNet' };   // other groups: server message, else script.errGeneric
const FILE_ERR_TEXT = { unsupported_file_type: 'script.errFileType', file_too_large: 'script.errFileBig', too_large: 'script.errFileBig', file_too_small: 'script.errFileSmall',
  empty_file: 'script.errFileSmall', empty_document: 'script.errFileSmall', invalid_text_file: 'script.errFileEncoding',
  invalid_text_encoding: 'script.errFileEncoding', text_too_long: 'script.errFileWords', no_text_layer: 'script.errFileNoText' };   // other file codes: script.errFile

/* Chat endpoints (Member 2 contract + PR 1 async step/ETA job routes). */
const URL_SUGGEST = '/api/script-chat/suggest', URL_SELECT = '/api/script-chat/select-topic', URL_MESSAGE = '/api/script-chat/message';
const URL_MESSAGE_JOBS = '/api/script-chat/message/jobs', URL_CHAT_JOBS = '/api/script-chat/jobs/';
const STEPS_MESSAGE = ['validating_input', 'moderating', 'updating_context', 'compacting_context', 'analyzing_with_llm'];
const STEPS_GENERATE = ['validating_input', 'extracting', 'moderating', 'generating', 'validating_output'];
const TOPIC_MAX_CHARS = 120;                                           // longest free-topic text sent as `topic`
/* Client-side file limits (hydrated from GET /api/config; the server remains the source of truth). */
const fileLimits = () => {
  const txtMax = Number(CONFIG.MAX_TEXT_FILE_BYTES) || 2 * 1024 * 1024;
  return {
    '.md': { min: 1, max: txtMax },
    '.txt': { min: 1, max: txtMax },
  };
};

/* ---------- Chat state: in-memory session state, mirrored to localStorage per user ----------
   The visible conversation (user messages, topic cards, gathering replies, blocked notices, finished scripts) is kept in
   `psa.chat.<userId>` and active session metadata (`picking_topic`, `gathering`, `generated`) in `psa.chatSession.<userId>`
   so F5 reload preserves the current chat state while the backend session is within its 30-minute sliding TTL.
   chatStage: 'idle' | 'picking_topic' | 'gathering' | 'generated'. chatEpoch grows on every New chat so that answers
   of an older turn can tell they are stale. chatAbort / chatPollTimer belong to the turn that is running.
   chatSeed = {prompt, fileName} of the first request (names a free-topic script); chatCards = the bubble holding the topic cards.
   assistantTurn = 1 on opening question (no Generate), >= 2 on gathering follow-ups (every Turn 2+ reply keeps its Generate button in chatGenBtns). */
/* chatHasScript = this active session already produced a script (stays true while chatting on afterwards; restored on F5
   only while the saved session is still within TTL). While it is true the Composer's action button is Regenerate (see syncComposerAction). Part of NO_SESSION, so New chat / expired session / other account reset it.
   chatRegenCount = Regenerate runs started in this session (see startGenerate). */
const NO_SESSION = { chatSessionId: null, chatStage: 'idle', chatHasScript: false, chatRegenCount: 0, assistantTurn: 0, canGenerateNow: false, chatGenBtns: [], selectedTemplate: null, sessionFiles: [], chatSeed: null, chatCards: null };
/* Rate limit waits (see activeBlock). Not part of NO_SESSION: New chat must not lift them. */
const NO_BLOCK = { chatRegenBlock: null, chatAllBlock: null, chatBlockOwner: null, chatBlockTimer: null, chatBlockError: null };
const BLOCK_TICK_MS = 1000;
const activeLoadingBubbles = new Set();
export function initChatState() {
  Object.assign(S, NO_SESSION, NO_BLOCK, { chatGenBtns: [], lastCooldownReplyIdx: -1, chatEpoch: 0, chatPollTimer: null, chatAbort: null, chatOwner: null });
}
initChatState();
function syncGenerateButtons() {
  S.chatGenBtns = (S.chatGenBtns || []).filter(b => b && b.isConnected);
  const locked = !!S.chatBusy || !!activeBlock(false);
  S.chatGenBtns.forEach(b => { b.disabled = locked; });
}
function syncRetryButtons() {
  $$('[data-a=retry]', $('#chatFeed')).forEach(b => {
    const sc = b.closest('.bubble') && b.closest('.bubble')._script;
    b.disabled = !!S.chatBusy || !!activeBlock(sc && sc.again === true);
  });
}
const setComposerBusy = on => {
  S.chatBusy = on; syncComposerAction(); syncGenerateButtons(); syncRetryButtons();
};
/* #composerSend is Send until the session has a script, then Regenerate in the same place (the text box is the feedback).
   Compares with the last state kept on the button first: only a mode change rewrites the label and placeholder (static text
   from T(), never user text) and refits the text box once. The disabled flag and the hint line also follow a rate limit wait.
   Called from setComposerBusy, paintBlocks and wherever chatHasScript changes (startNewChat reaches it through setComposerBusy(false)). */
function latestChatScriptText() {
  if (S.readerScript && typeof S.readerScript.text === 'string' && S.readerScript.text.trim()) {
    return S.readerScript.text;
  }
  const hist = S.chatHistory || [];
  for (let i = hist.length - 1; i >= 0; i -= 1) {
    const sc = hist[i] && hist[i].script;
    if (sc && typeof sc.text === 'string' && sc.text.trim()) return sc.text;
  }
  return '';
}
function syncComposerAction() {
  const btn = $('#composerSend'), prev = btn._state || { mode: 'send', disabled: false }, block = activeBlock(true);
  const next = composerActionState({ busy: S.chatBusy, hasScript: S.chatHasScript, cooldownLeftS: block ? block.left : 0 });
  const regen = next.mode === 'regenerate';
  if (next.mode !== prev.mode) {
    const label = T(regen ? 'script.editScript' : 'script.send'), input = $('#composerInput');
    btn.classList.toggle('is-regen', regen);
    btn.setAttribute('aria-label', label); btn.title = label;
    const lblSpan = $('.lbl-regen', btn);
    if (lblSpan) lblSpan.textContent = T('script.editScript');
    input.setAttribute('placeholder', T(regen ? 'script.placeholderEdit' : input.getAttribute('data-t-ph')));
    fitComposer();
  }
  btn._state = next; btn.disabled = next.disabled;
  const newVerBtn = $('#composerNewVersion');
  if (newVerBtn) {
    newVerBtn.hidden = !regen;
    newVerBtn.disabled = !!S.chatBusy || !!activeBlock(false);
    const nvAria = T('script.newVersionAria');
    const nvTip = T('script.newVersionTooltip');
    newVerBtn.setAttribute('aria-label', nvAria);
    newVerBtn.setAttribute('data-tooltip', nvTip);
    newVerBtn.title = nvTip;
  }
  syncComposerHint(regen);
}
/* The line under the Composer: a countdown while the next run of this mode is blocked, else the mode's own hint.
   It has no live region, so a screen reader does not read it every second. */
function syncComposerHint(regen) {
  const hint = $('#composerFileHint');
  if (!hint) return;
  const block = activeBlock(regen);
  const compact = typeof matchMedia === 'function' && matchMedia('(max-width: 720px)').matches;
  const text = block ? waitText(regen ? 'script.regenWaitHint' : 'script.generateWaitHint', block)
    : T(regen ? (compact ? 'script.editHintMobile' : 'script.editHint') : hint.getAttribute('data-t'));
  hint.style.minHeight = block ? hint.offsetHeight + 'px' : '';   // measured before the new text: the line never shrinks during a countdown
  if (hint.textContent !== text) hint.textContent = text;
}
if (typeof matchMedia === 'function') {
  const _mobileHintMq = matchMedia('(max-width: 720px)');
  if (typeof _mobileHintMq.addEventListener === 'function') {
    _mobileHintMq.addEventListener('change', () => syncComposerHint(S.chatHasScript === true));
  }
}
/* Removes all Turn 2+ Generate action buttons once the first script of the session finishes (Composer is now Regenerate). */
function dropGenerateButton() {
  (S.chatGenBtns || []).forEach(btn => { if (btn && btn.isConnected) (btn.closest('.acts') || btn).remove(); });
  S.chatGenBtns = [];
}
function stopLoadingTicker(ai) {
  if (!ai) return;
  if (ai._etaTimer) { clearInterval(ai._etaTimer); ai._etaTimer = null; }
  activeLoadingBubbles.delete(ai);
}
function stopAllLoadingTickers() {
  activeLoadingBubbles.forEach(ai => { if (ai._etaTimer) clearInterval(ai._etaTimer); ai._etaTimer = null; });
  activeLoadingBubbles.clear();
}
/* Category and Duration belong to the session once it exists, so they lock until New chat
   and collapse into 2 compact chips so the Composer stays slim and jump-free in split mode. */
function syncLockedSetupChips(locked) {
  const composer = $('#studioComposer'), chips = $('#composerLockedChips');
  if (composer) composer.classList.toggle('is-locked', Boolean(locked));
  if (chips) chips.hidden = !locked;
  if (!locked) return;
  const topicSel = $('#composerTopic'), durSel = $('#composerDuration');
  const topicChip = $('#composerTopicChip'), durChip = $('#composerDurationChip');
  if (topicChip && topicSel) topicChip.textContent = topicLabel(topicSel.value);
  if (durChip && durSel) durChip.textContent = (durSel.value || '5') + ' ' + T('script.min');
}
const lockSetup = on => {
  $('#composerTopic').disabled = on;
  $('#composerDuration').disabled = on;
  syncLockedSetupChips(on);
};
/* Chips of the files the session holds (names from files_loaded); view only, the contract has no call to remove a file */
function setSessionFiles(list) {
  if (!Array.isArray(list)) return;
  S.sessionFiles = list.map(f => (typeof f === 'string' ? f : f && f.name)).filter(Boolean);   // contract says names; objects are tolerated
  renderSessionFiles();
}
function renderSessionFiles() {
  const box = $('#sessionFiles'); box.replaceChildren();
  S.sessionFiles.forEach(name => {
    const chip = document.createElement('span'); chip.className = 'fchip ro'; chip.textContent = name; box.appendChild(chip);
  });
}
/* New chat: drop the running turn (timer, request, answer) and every piece of chat state, then show the greeting
   like resetChat() in modals/auth_panel.js does. Works while a turn is busy.
   opts.restore: show the conversation kept in localStorage again (new login, expired session). Without it (the New chat
   button) the stored conversation is cleared too. */
let flashTimer = null;
let flashRow = null;
function makeClientMsgId() {
  return 'msg_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}
function findChatRowForSource(msgId, fileName) {
  const feed = $('#chatFeed');
  if (!feed) return null;
  if (typeof msgId === 'string' && msgId) {
    const rows = $$('.msg-row.me[data-msg-id]', feed);
    for (let i = 0; i < rows.length; i += 1) {
      if (rows[i].getAttribute('data-msg-id') === msgId) return rows[i];
    }
  }
  if (typeof fileName === 'string' && fileName && Array.isArray(S.chatHistory)) {
    for (let i = S.chatHistory.length - 1; i >= 0; i -= 1) {
      const m = S.chatHistory[i];
      if (m && m.role === 'me' && m.file_name === fileName && m.bubble && m.bubble.isConnected) {
        return m.bubble.closest('.msg-row');
      }
    }
  }
  return null;
}
export function canJumpToChatMessage(msgId, fileName) {
  return !!findChatRowForSource(msgId, fileName);
}
export function jumpToChatMessage(msgId, fileName) {
  const row = findChatRowForSource(msgId, fileName);
  if (!row) return false;
  if (flashTimer) { clearTimeout(flashTimer); flashTimer = null; }
  if (flashRow && flashRow !== row) flashRow.classList.remove('msg-flash');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  row.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
  row.classList.remove('msg-flash');
  void row.offsetWidth;
  row.classList.add('msg-flash');
  flashRow = row;
  flashTimer = setTimeout(() => {
    row.classList.remove('msg-flash');
    if (flashRow === row) flashRow = null;
    flashTimer = null;
  }, 2200);
  return true;
}
export function startNewChat(opts = {}) {
  S.chatEpoch += 1;
  S.chatFileCheck = null;
  clearTimeout(S.chatPollTimer); S.chatPollTimer = null;
  if (flashTimer) { clearTimeout(flashTimer); flashTimer = null; }
  flashRow = null;
  stopAllLoadingTickers();
  if (S.chatAbort) { S.chatAbort.abort(); S.chatAbort = null; }
  Object.assign(S, NO_SESSION, { chatGenBtns: [] });
  closeReader(false, { clear: true });
  setComposerBusy(false); lockSetup(false); renderSessionFiles();
  $('#chatFeed').innerHTML = '<p class="note chat-hint">' + esc(T('script.hint')) + '</p>';   // first line of the feed, scrolls away with the chat
  addBubble('ai', '<p></p>', !opts.restore).querySelector('p').textContent = T('script.greeting', { name: S.user ? S.user.name : FALLBACK_USER_NAME });
  S.chatHistory = [];
  if (opts.restore) restoreChat();
  else if (S.user) clearChatHistory(S.user.id);
  S.chatFile = null; renderChatFile(); $('#composerInput').value = ''; S.composerFolded = false; fitComposer(); clearErr($('#composerError'));
}

/* ---------- Script (Generate Script) ---------- */
export const CAT_LABELS = Object.assign({}, TOPICS, { free: 'Free topic (LLM)' });
export const topicLabel = k => CAT_LABELS[k] || TOPICS[k] || k;
/* Saving a script (POST /api/scripts) lives in screens/saved_scripts.js (saveScriptAs). */
/* Category select: one of the six fixed categories (no free topic). There is no template choice in the
   UI any more; the request keeps its fields (tplId empty) until the backend is updated. */
export function fillTopicSelect() {
  const sel = $('#composerTopic'), keep = sel.value;
  if (!S.apiTopics) {
    fetch('/api/topics').then(r => r.ok ? r.json() : null).then(d => {
      if (d && d.topics) { S.apiTopics = d.topics; S.apiCategories = d.categories || []; fillTopicSelect(); }
    }).catch(() => {});
  }
  const keys = Object.keys(TOPICS);
  sel.innerHTML = keys.map(k => '<option value="' + k + '">' + esc(topicLabel(k)) + '</option>').join('');
  if (keep && keys.indexOf(keep) >= 0) sel.value = keep;
}
/* Chat-app layout: each message is a row with the sender's picture outside the bubble,
   the assistant's logo on the left, the user's avatar (photo or initial) on the right. */
export function addBubble(cls, html, animate = true) {
  const feed = $('#chatFeed'), row = document.createElement('div'), d = document.createElement('div');
  const mine = cls.split(' ').indexOf('me') >= 0;
  row.className = 'msg-row ' + (mine ? 'me' : 'ai');
  const pic = document.createElement('span');
  pic.className = mine ? 'avatar msg-av' : 'msg-av msg-ai';
  pic.setAttribute('aria-hidden', 'true');
  if (mine) paintAvatar(pic); else pic.innerHTML = IC.ai;
  d.className = 'bubble ' + cls;
  if (cls === 'ai') d.innerHTML = '<div class="who">' + IC.ai + '<span>' + esc(T('script.assistant')) + '</span></div>' + html;
  else d.innerHTML = html;
  row.append(pic, d);
  feed.appendChild(row);
  d.remove = () => row.remove();   // callers remove the bubble; take its picture with it
  /* Chat-style entry: the feed glides down to the new message while it rises and fades in */
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (animate && !calm && d.animate && feed.offsetParent) {
    feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
    row.animate([{ opacity: 0, transform: 'translateY(24px) scale(.98)' }, { opacity: 1, transform: 'none' }],
      { duration: 420, easing: 'cubic-bezier(.2, .7, .3, 1)' });
  } else feed.scrollTop = feed.scrollHeight;
  return d;
}
/* The answer replaces the loading lines in the same bubble: fade the new content in and glide to the bottom */
export function revealBubble(d) {
  const feed = $('#chatFeed');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !d.animate) { feed.scrollTop = feed.scrollHeight; return; }
  [...d.children].slice(1).forEach((el, i) => el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
    { duration: 380, delay: i * 50, easing: 'cubic-bezier(.2, .7, .3, 1)', fill: 'backwards' }));
  feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
}
export function renderChatFile() {
  const box = $('#composerFile'), had = !!$('.fchip', box) && !box._closing;   // a chip that is closing counts as gone
  if (!S.chatFile) { if (had) growFileBox(box, false); return; }
  box.innerHTML = '<span class="fchip"><span></span><button type="button" class="btn btn-ghost btn-sm iconbtn" id="chatFileX">' + IC.x + '</button></span>';
  $('.fchip > span', box).textContent = S.chatFile.name;
  $('#chatFileX').setAttribute('aria-label', T('common.delete') + ' ' + S.chatFile.name);
  if (!had) growFileBox(box, true);
}
/* The File Chip row opens and closes smoothly: its height grows from 0 (or shrinks to 0) while the chip fades,
   so the Composer above the text box moves with it instead of jumping */
const FILE_BOX_MS = 260;
function growFileBox(box, open) {
  box.getAnimations().forEach(a => a.cancel());
  if (calmMotion() || !box.animate) { if (!open) box.innerHTML = ''; return; }
  const h = box.scrollHeight;
  const frames = [{ height: '0px', opacity: 0, transform: 'translateY(6px)' }, { height: h + 'px', opacity: 1, transform: 'none' }];
  box.style.overflow = 'hidden';
  const a = box.animate(open ? frames : frames.reverse(), { duration: FILE_BOX_MS, easing: 'cubic-bezier(.2, .7, .3, 1)', fill: open ? 'none' : 'forwards' });
  box._closing = !open;
  a.onfinish = () => { box.style.overflow = ''; box._closing = false; if (!open) { box.innerHTML = ''; a.cancel(); } };
  a.oncancel = () => { box.style.overflow = ''; box._closing = false; };
}
export function titleFrom(txt, file, topic) {
  if (txt) {
    const clean = txt.replace(/<\/?\s*[a-z][a-z0-9]{0,12}(?:\s+[^<>]{0,80})?\/?>/gi, ' ').replace(/[*_`#]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (clean) {
      const words = clean.split(/\s+/);
      const w = words.slice(0, 4).join(' ');
      return w.charAt(0).toUpperCase() + w.slice(1) + (words.length > 4 ? '…' : '');
    }
  }
  if (file) return file.name.replace(/\.(md|txt)$/i, '');
  return topicLabel(topic);
}
/* Text sent to /api/generate-script as `topic` when no template was picked: the first prompt (cut at a word
   boundary near TOPIC_MAX_CHARS), else the file name without its extension, else the category name. */
export function freeTopicText(prompt, fileName, category) {
  const text = (prompt || '').replace(/^#+\s+/, '').replace(/\s+/g, ' ').trim();
  if (text) {
    const chars = Array.from(text);   // by code point, never splits an emoji
    if (chars.length <= TOPIC_MAX_CHARS) return text;
    const cut = chars.slice(0, TOPIC_MAX_CHARS).join(''), at = cut.lastIndexOf(' ');
    return (at > TOPIC_MAX_CHARS / 2 ? cut.slice(0, at) : cut).trim();
  }
  return (fileName || '').replace(/\.(md|txt)$/i, '').trim() || topicLabel(category);
}
export function renderBlockedBubble(ai) {
  ai.classList.add('blocked');
  ai.innerHTML = '<div class="who">' + IC.ai + '<span>' + esc(T('script.assistant')) + '</span></div>' +
    '<div class="row"><span class="pill bad">' + IC.alert + esc(T('script.blockedTag')) + '</span></div>' +
    '<h3 class="blk-t">' + esc(T('script.blockedTitle')) + '</h3>' +
    '<p>' + esc(T('script.blockedHarm')) + '</p>' +
    '<p class="note" style="margin-top:8px">' + esc(T('script.blockedNext')) + '</p>';
}
/* The latest Script Studio chat, kept in localStorage per user so two accounts on one browser never see each other's chat.
   Active session metadata lives in a companion key (`psa.chatSession.<userId>`) so F5 reload preserves topic selection,
   pre-generation Q&A, and Regenerate mode while the backend session stays within its 30-minute TTL, without breaking the
   `psa.chat.<userId>` array format. */
const chatHistoryKey = userId => 'psa.chat.' + userId;
const chatSessionKey = userId => 'psa.chatSession.' + userId;
function clearChatSession(userId) {
  if (!userId) return;
  try { localStorage.removeItem(chatSessionKey(userId)); } catch (e) { /* storage may be unavailable */ }
}
function persistChatSession() {
  if (!S.user || !S.user.id || !S.chatSessionId) return;
  if (S.chatStage !== 'picking_topic' && S.chatStage !== 'gathering' && S.chatStage !== 'generated') return;
  try {
    const topicSel = $('#composerTopic'), durSel = $('#composerDuration');
    localStorage.setItem(chatSessionKey(S.user.id), JSON.stringify({
      chatSessionId: S.chatSessionId,
      chatStage: S.chatStage,
      chatHasScript: S.chatHasScript === true,
      chatRegenCount: S.chatRegenCount || 0,
      assistantTurn: S.assistantTurn || 0,
      canGenerateNow: S.canGenerateNow === true,
      selectedTemplate: S.selectedTemplate ? { template_id: S.selectedTemplate.template_id || null, topic: S.selectedTemplate.topic || null } : null,
      sessionFiles: Array.isArray(S.sessionFiles) ? S.sessionFiles.slice() : [],
      chatSeed: S.chatSeed
        ? Object.assign(
            { prompt: S.chatSeed.prompt || '', fileName: S.chatSeed.fileName || '' },
            S.chatSeed.needsTopic === true ? { needsTopic: true } : null
          )
        : null,
      category: topicSel ? topicSel.value : '',
      duration_min: durSel ? (Number(durSel.value) || 5) : 5,
      savedAt: Date.now(),
    }));
  } catch (e) { /* storage may be unavailable or full */ }
}
export function clearChatHistory(userId) {        // on New chat, Log out and Delete account, not on session expiry
  if (!userId) return;
  try { localStorage.removeItem(chatHistoryKey(userId)); } catch (e) { /* storage may be unavailable */ }
  clearChatSession(userId);
}
function chatMaxMessages() {
  return Math.max(1, Number(CONFIG.CHAT_HISTORY_MAX_MESSAGES) || 1);   // default lives in CONFIG; 1 only guards a broken value
}
function isQuotaError(e) {                        // localStorage is full (name/code differ between browsers)
  return !!e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014);
}
function persistedMessage(message) {
  if (message.role === 'me') {
    const out = {
      role: 'me',
      text: message.text,
      topic: message.topic,
      duration_min: message.duration_min,
      file_name: message.file_name || null,
    };
    if (typeof message.id === 'string' && message.id) out.id = message.id;
    return out;
  }
  if (message.blocked) return { role: 'ai', blocked: true };
  if (message.topics) {
    const t = message.topics;
    return {
      role: 'ai',
      topics: {
        suggestions: Array.isArray(t.suggestions)
          ? t.suggestions
              .filter(s => s && typeof s.template_id === 'string' && typeof s.topic === 'string')
              .map(s => ({
                template_id: s.template_id,
                topic: s.topic,
                duration_min: Number.isFinite(Number(s.duration_min)) ? Number(s.duration_min) : 0,
              }))
          : [],
        recommend_free_topic: t.recommend_free_topic === true,
        picked: t.picked === true,
        picked_template_id: typeof t.picked_template_id === 'string' ? t.picked_template_id : null,
      },
    };
  }
  if (message.gather) {
    const g = message.gather;
    return {
      role: 'ai',
      gather: {
        reply_message: typeof g.reply_message === 'string' ? g.reply_message : '',
        assistant_turn: Number.isInteger(g.assistant_turn) && g.assistant_turn >= 0 ? g.assistant_turn : 0,
        can_generate: g.can_generate === true,
        ready_to_generate: g.ready_to_generate === true,
      },
    };
  }
  const sc = message.script;
  return {
    role: 'ai',
    script: {
      title: sc.title,
      cardName: sc.cardName,
      text: sc.text,
      topic: sc.topic,
      duration_min: sc.duration_min,
      source: sc.source,
      template_id: sc.template_id || null,
      models_used: sc.models_used || [],
      citations: sc.citations || [],
      savedId: sc.savedId || null,
      warnings: sc.warnings || [],
    },
  };
}
/* Only the stored copy is capped: the chat on screen keeps every message of this visit. */
function storedChat(skip) {                       // newest N messages, minus `skip` oldest ones after a quota error
  return S.chatHistory.slice(-chatMaxMessages()).slice(skip).map(persistedMessage);
}
export function persistChat() {
  if (!S.user || !S.user.id || !S.chatHistory.length) return;
  const key = chatHistoryKey(S.user.id);
  try {
    localStorage.setItem(key, JSON.stringify(storedChat(0)));
  } catch (e) {
    if (!isQuotaError(e)) return;
    try { localStorage.setItem(key, JSON.stringify(storedChat(1))); } catch (retryError) { /* blocked or still full */ }
  }
}
/* A saved script was renamed: the chat bubbles of the same script show the new name. */
export function renameChatScript(id, title) {
  let changed = false;
  S.chatHistory.forEach(m => {
    if (!m.script || m.script.savedId !== id) return;
    m.script.title = m.script.cardName = title; changed = true;
    const name = m.bubble && $('.fc-name', m.bubble);
    if (name) name.textContent = title;
  });
  if (changed) persistChat();
}
/* A saved script was deleted: its chat bubbles must save it again next time. */
export function forgetSavedScript(id) {
  let changed = false;
  S.chatHistory.forEach(m => { if (m.script && m.script.savedId === id) { m.script.savedId = null; changed = true; } });
  if (changed) persistChat();
}
function recordChatMessage(message) {
  S.chatHistory.push(message);
  persistChat();
}
function renderUserMessage(message, animate = false) {
  const bubble = addBubble('me', '<span></span>', animate);
  if (typeof message.id === 'string' && message.id) {
    const row = bubble.closest('.msg-row');
    if (row) row.setAttribute('data-msg-id', message.id);
  }
  bubble.firstChild.textContent = [
    message.text || '',
    message.file_name ? '📎 ' + message.file_name : '',
  ].filter(Boolean).join('\n');
  return bubble;
}
/* Remove a just-appended user bubble when its request is refused (e.g. 429 cooldown, 422 gibberish_input
   or a rejected file) so returning the draft does not leave duplicate user bubbles on resend. */
function removePendingUserMsg(ai) {
  const msg = ai && ai._userMsg;
  if (!msg) return;
  ai._userMsg = null;
  const idx = S.chatHistory.indexOf(msg);
  if (idx >= 0 && S.chatHistory.slice(idx + 1).some(m => m.script)) return;   // an old Try again: a script already followed it, keep it
  if (msg.bubble && msg.bubble.isConnected) msg.bubble.remove();
  if (idx >= 0) S.chatHistory.splice(idx, 1);
  if (S.user && S.user.id) {
    if (S.chatHistory.length) persistChat();
    else {
      try { localStorage.removeItem(chatHistoryKey(S.user.id)); } catch (e) { /* storage may be unavailable */ }
    }
  }
}
/* The file card itself opens the reader; Practice is the main action. */
function scriptCardHtml() {
  return '<button type="button" class="fcard fcard-open" data-a="view">' +
    IC.file +
    '<span class="fc-main"><span class="fc-name"></span><span class="note"></span></span>' +
    '<span class="fc-badge"></span>' +
    '</button>';
}
function fillScriptBubble(ai, sc) {
  stopLoadingTicker(ai);
  ai.innerHTML = '<div class="who">' + IC.ai + '<span>' + esc(T('script.assistant')) + '</span></div>' + scriptCardHtml();
  $('.fc-name', ai).textContent = sc.cardName;
  const wc = wordsOf(sc.text);
  /* The name shown in the Script Bubble is the Script Title now, so the Topic label sits in the note (skipped when it equals the name, e.g. old chats) */
  const topic = sc.topic ? topicLabel(sc.topic) : '';
  // phones show the word count only: Category and duration sit in .fc-extra
  const note = $('.fc-main .note', ai), extra = document.createElement('span');
  extra.className = 'fc-extra';
  extra.textContent = (topic && topic !== sc.cardName ? topic + ' · ' : '') + sc.duration_min + ' ' + T('script.min') + ' · ';
  note.replaceChildren(extra, document.createTextNode(wc + ' ' + T('script.words') + (sc.warnings.length ? ' · ' + T('script.hasNotes') : '')));
  const viewBtn = $('[data-a=view]', ai);
  viewBtn.setAttribute('aria-label', T('script.viewAria', { title: sc.cardName }));
  const viewing = S.readerScript === sc;
  viewBtn.classList.toggle('is-viewing', viewing);
  const badge = $('.fc-badge', ai);
  if (badge) badge.textContent = T(viewing ? 'reader.viewing' : 'reader.openCard');
  ai._script = sc;
}
export function restoreChat() {
  if (!S.user || !S.user.id) return false;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(chatHistoryKey(S.user.id)) || 'null'); } catch (e) { return false; }
  if (!Array.isArray(saved)) return false;
  const history = saved.filter(item =>
    item && (
      (item.role === 'me' && typeof item.text === 'string')
      || (item.role === 'ai' && (
        item.blocked === true
        || (item.topics && Array.isArray(item.topics.suggestions))
        || (item.gather && typeof item.gather.reply_message === 'string')
        || (item.script && typeof item.script.text === 'string')
      ))
    )
  ).slice(-chatMaxMessages());
  if (!history.length) {
    clearChatSession(S.user.id);
    return false;
  }
  S.chatGenBtns = [];
  S.chatCards = null;
  let rawSess = null;
  try { rawSess = JSON.parse(localStorage.getItem(chatSessionKey(S.user.id)) || 'null'); } catch (e) { rawSess = null; }
  let sess = parseRestoredChatSession(rawSess);
  let lastTopicsIdx = -1;
  history.forEach((item, idx) => { if (item.role === 'ai' && item.topics) lastTopicsIdx = idx; });
  if (sess) {
    const validForHistory =
      (sess.chatStage === 'generated' && history.some(item => item.role === 'ai' && item.script))
      || (sess.chatStage === 'picking_topic' && lastTopicsIdx >= 0 && history[lastTopicsIdx].topics.picked !== true)
      || sess.chatStage === 'gathering';
    if (!validForHistory) {
      sess = null;
      clearChatSession(S.user.id);
    }
  } else if (rawSess !== null) {
    clearChatSession(S.user.id);
  }
  if (sess) {
    S.chatSessionId = sess.chatSessionId;
    S.chatStage = sess.chatStage;
    S.chatHasScript = sess.chatHasScript;
    S.chatRegenCount = sess.chatRegenCount;
    S.assistantTurn = sess.assistantTurn;
    S.canGenerateNow = sess.canGenerateNow;
    S.selectedTemplate = sess.selectedTemplate;
    S.chatSeed = sess.chatSeed;
    const topicSel = $('#composerTopic'), durSel = $('#composerDuration');
    if (topicSel && sess.category && [...topicSel.options].some(o => o.value === sess.category)) topicSel.value = sess.category;
    if (durSel && sess.duration_min) durSel.value = String(sess.duration_min);
    setSessionFiles(sess.sessionFiles);
    lockSetup(true);
    syncComposerAction();
  }
  S.chatHistory = history;
  history.forEach((item, idx) => {
    if (item.role === 'me') {
      item.bubble = renderUserMessage(item);
      return;
    }
    if (item.blocked) {
      const bubble = addBubble('ai', '', false);
      renderBlockedBubble(bubble);
      item.bubble = bubble;
      return;
    }
    if (item.topics) {
      const t = item.topics;
      const list = Array.isArray(t.suggestions)
        ? t.suggestions.filter(s => s && typeof s.template_id === 'string' && typeof s.topic === 'string')
        : [];
      const activeCards = !!(sess && S.chatStage === 'picking_topic' && t.picked !== true && idx === lastTopicsIdx);
      const bubble = addBubble('ai', '', false);
      renderTopicCards(bubble, list, t.recommend_free_topic === true, {
        animate: false,
        disabled: !activeCards,
        picked: t.picked === true,
        pickedTemplateId: t.picked_template_id ?? null,
      });
      if (activeCards) S.chatCards = bubble;
      item.bubble = bubble;
      return;
    }
    if (item.gather) {
      const g = item.gather;
      const bubble = addBubble('ai', '', false);
      const allowButton = Boolean(sess && S.chatStage === 'gathering' && S.canGenerateNow === true && !S.chatHasScript && idx > lastTopicsIdx);
      renderGatherBubble(bubble, g, { animate: false, record: false, allowButton });
      item.bubble = bubble;
      return;
    }
    const sc = item.script;
    sc.title = typeof sc.title === 'string' ? sc.title : '';
    sc.cardName = typeof sc.cardName === 'string' ? sc.cardName : sc.title;
    sc.text = typeof sc.text === 'string' ? sc.text : '';
    sc.topic = typeof sc.topic === 'string' ? sc.topic : '';
    sc.duration_min = Number.isFinite(sc.duration_min) ? sc.duration_min : 5;
    sc.source = typeof sc.source === 'string' ? sc.source : 'written';
    sc.template_id = typeof sc.template_id === 'string' ? sc.template_id : null;
    sc.savedId = typeof sc.savedId === 'string' ? sc.savedId : null;
    sc.warnings = Array.isArray(sc.warnings) ? sc.warnings : [];
    sc.citations = Array.isArray(sc.citations) ? sc.citations : [];
    sc.models_used = Array.isArray(sc.models_used) ? sc.models_used : [];
    sc.req = null;   // the chat session it came from is gone after a reload
    const bubble = addBubble('ai', '', false);
    fillScriptBubble(bubble, sc);
    item.bubble = bubble;
  });
  let latestScript = null;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i] && history[i].role === 'ai' && history[i].script) { latestScript = history[i].script; break; }
  }
  if (latestScript) {
    if ((window.innerWidth || 1024) > 960) openReader(latestScript, { silent: true });
    else {
      S.readerScript = latestScript;
      const toggle = $('#studioDraftToggle');
      if (toggle) toggle.hidden = false;
    }
  }
  return true;
}
/* Error bubble; plain text uses textContent (may come from server), while rich coach replies use XSS-safe formatReplyMarkup.
   Only a failed script turn (ai._script.req) gets the Try again button; a failed chat turn gives the typed text back. */
function renderErrorBubble(ai, text, opts = {}) {
  const { rich = false, allowRetry = true } = opts;
  stopLoadingTicker(ai);
  const retry = allowRetry && ai._script && ai._script.req;
  ai.innerHTML = '<div class="who">' + IC.ai + '<span>' + esc(T('script.assistant')) + '</span></div>' +
    (rich ? '<p class="reply"></p>' : '<p class="note"></p>') +
    (retry ? '<div class="acts"><button class="btn btn-sm" type="button" data-a="retry"></button></div>' : '');
  if (rich) $('.reply', ai).innerHTML = formatReplyMarkup(text);
  else $('.note', ai).textContent = text;
  if (retry) {
    const btn = $('[data-a=retry]', ai);
    btn.textContent = T('script.tryAgain');
    btn.disabled = !!S.chatBusy || !!activeBlock(ai._script.again === true);
  }
  revealBubble(ai);
}
/* Category mismatch refusal bubble (Contract B.2): explains the suggested category and offers a one-click
   Start New chat button that pre-selects the matching category. */
function renderCategoryMismatchBubble(ai, message, extra) {
  stopLoadingTicker(ai);
  const selected = extra && typeof extra.selected_category_label === 'string' ? extra.selected_category_label.trim() : '';
  const suggested = extra && typeof extra.suggested_category_label === 'string' ? extra.suggested_category_label.trim() : '';
  const suggestedSlug = extra && typeof extra.suggested_category === 'string' ? extra.suggested_category.trim() : '';
  const validSlug = suggestedSlug && Object.hasOwn(TOPICS, suggestedSlug) ? suggestedSlug : '';
  const bodyText = selected && suggested
    ? T('script.errCategoryMismatch', { selected, suggested })
    : (message || T('script.errCategoryMismatchGeneric'));
  const btnLabel = validSlug && suggested
    ? T('script.startNewChatCat', { suggested })
    : T('script.startNewChatPlain');
  ai.innerHTML = '<div class="who">' + IC.ai + '<span>' + esc(T('script.assistant')) + '</span></div>' +
    '<p class="reply"></p>' +
    '<div class="acts"><button class="btn btn-primary btn-sm" type="button" data-a="new-chat-cat"></button></div>';
  $('.reply', ai).innerHTML = formatReplyMarkup(bodyText);
  const btn = $('[data-a=new-chat-cat]', ai);
  btn.textContent = btnLabel;
  if (validSlug) btn.setAttribute('data-cat', validSlug);
  revealBubble(ai);
}
/* Conversational assistant bubble explaining why a Regenerate request could not run (empty input,
   missing change instructions, over-limit text, or active cooldown/rate limit). */
function renderCoachNoticeBubble(text) {
  const ai = addBubble('ai', '<p class="reply"></p>', true);
  $('.reply', ai).innerHTML = formatReplyMarkup(text);
  return ai;
}
function cooldownReplyText(wait) {
  const templates = T('script.regenCooldownReplies');
  const picked = pickCooldownReply(templates, wait, S.lastCooldownReplyIdx);
  if (picked.text) {
    S.lastCooldownReplyIdx = picked.index;
    return picked.text;
  }
  return T('script.errRateCooldown', { wait });
}
function rateLimitChatReply(limit) {
  const wait = formatRetryWait(limit.left);
  if (limit.reason === 'cooldown') return cooldownReplyText(wait);
  if (limit.reason === 'regenerate_quota') return T('script.regenRefuseQuota', { wait });
  if (limit.reason === 'generate_quota') return T('script.regenRefuseGenerateQuota', { wait });
  if (limit.reason === 'job_running') return T('script.regenRefuseBusy', { wait });
  return waitText(rateLimitTextKey(limit.reason), limit);
}
/* Which message group an error belongs to: error_code first, HTTP status only when there is no known code. */
export function chatErrorKind(code, status) {
  if (Object.hasOwn(ERR_KIND, code)) return ERR_KIND[code];
  return status === 429 ? 'rate' : status === 503 ? 'generation' : 'other';
}
/* One place for every chat error. `ai` is the loading bubble of the failed turn (ai._script.req and .again are kept for Try again).
   Each error group has its own message. A session error starts a new chat but keeps the user's text (except in a Regenerate turn, see below).
   limit ({left, reason}, optional) = the wait of a script run refused by the rate limit; its message replaces the plain "rate" one. */
export function handleChatError(ai, code, message, status, limit, extra) {
  stopLoadingTicker(ai);
  const kind = chatErrorKind(code, status);
  if (kind === 'file') {   // own message per error code (a server message is only the fallback); the typed text comes back
    const input = $('#composerInput'), textTooLongNoFile = code === 'text_too_long' && !ai._file;
    const errMsg = textTooLongNoFile
      ? (message || T('script.errLong', { max: (Number(CONFIG.COMPOSER_MAX_WORDS) || 2000).toLocaleString('en-US') }))
      : (Object.hasOwn(FILE_ERR_TEXT, code) ? T(FILE_ERR_TEXT[code]) : (message || T('script.errFile')));
    if (ai._file) removePendingUserMsg(ai);   // refused before the server took the turn
    ai.remove(); showErr($('#composerError'), errMsg);
    if (!input.value.trim() && ai._sent) { input.value = ai._sent; fitComposer(); }
    return;
  }
  if (kind === 'gibberish') {
    removePendingUserMsg(ai);
    giveBackDraft(ai);
    const richMsg = (message && message.includes('**'))
      ? message
      : (/random or repeated characters/i.test(message || '') ? T('script.errGibberish') : (message || T('script.errGibberish')));
    renderErrorBubble(ai, richMsg, { rich: true, allowRetry: false });
    return;
  }
  if (kind === 'category') {
    giveBackDraft(ai);
    renderCategoryMismatchBubble(ai, message, extra);
    return;
  }
  if (kind === 'blocked') {
    removePendingUserMsg(ai); giveBackDraft(ai);
    renderBlockedBubble(ai); recordChatMessage({ role: 'ai', blocked: true, bubble: ai });
    const findings = extra?.rejected_source === 'file' ? [] : (extra?.findings || []);
    openSafetyAlert(findings);
    const input = $('#composerInput');
    if (input.value && input.value === ai._sent) {
      const items = window.ScriptCheck.locateFindings(input.value, findings);
      setComposerMarks(items);
      if (items.length) $('#msMarksHint').hidden = false;
    }
    revealBubble(ai); return;
  }
  if (kind === 'session') {
    const input = $('#composerInput'), draft = input.value, sent = ai._sent;
    /* A Regenerate turn (its script run or its file step): the feedback already sits in the Chat Feed and the reset session is back to Send,
       so giving it back would make the next Send use "make it shorter" as a topic prompt. Only the toast tells the person. */
    const regen = ai._regen === true || !!(ai._script && ai._script.again === true);
    clearChatSession(S.user && S.user.id);
    toast(T('script.errSession'), true); startNewChat({ restore: true });   // the finished scripts stay on screen
    input.value = draft.trim() ? draft : (regen ? '' : (sent || '')); fitComposer();   // keep the draft, else the request that was just sent
    if (ai._file && !regen) { S.chatFile = ai._file; renderChatFile(); }   // startNewChat dropped the attachment: give it back too
    return;
  }
  const scriptTurn = !!(ai._script && ai._script.req);
  /* A chat turn gets its draft back (a script turn keeps its own Retry button). So does a Regenerate refused by the rate limit:
     the typed feedback only, never a file that /message already took (and remove the unsubmitted text-only user bubble so resend never duplicates it). */
  if (limit && ai._script && ai._script.again) removePendingUserMsg(ai);
  if (!scriptTurn || (limit && ai._script.again)) giveBackDraft(ai);
  /* The fallback says "writing your script" only for a script turn; a chat turn (topics, message) gets a neutral line */
  const isRateWithLimit = kind === 'rate' && limit;
  const bubbleText = isRateWithLimit ? rateLimitChatReply(limit)
    : Object.hasOwn(ERR_TEXT, kind) ? T(ERR_TEXT[kind]) : (message || T(scriptTurn ? 'script.errGeneric' : 'script.errChat'));   // fail-closed moderation never opens safetyAlert
  const toastText = isRateWithLimit ? waitText(rateLimitTextKey(limit.reason), limit) : bubbleText;
  toast(toastText, true);
  renderErrorBubble(ai, bubbleText, { rich: Boolean(isRateWithLimit) });
}
function stepLabel(key) {
  const map = T('script.steps');
  return (map && typeof map === 'object' && map[key]) ? map[key] : String(key || '').replace(/_/g, ' ');
}
function renderStepItems(listEl, steps) {
  if (!listEl) return;
  const visible = steps.filter(s => s.state !== 'skipped' && !(s.key === 'compacting_context' && s.state === 'pending'));
  listEl.replaceChildren();
  visible.forEach(s => {
    const li = document.createElement('li');
    li.className = 'turn-step is-' + s.state;
    li.setAttribute('data-step-key', s.key);
    const dot = document.createElement('span'); dot.className = 'st-dot'; dot.setAttribute('aria-hidden', 'true');
    const txt = document.createElement('span'); txt.textContent = stepLabel(s.key);
    li.append(dot, txt);
    listEl.appendChild(li);
  });
}
function updateLoadingBubble(ai, telemetry, headline) {
  if (!ai) return;
  const statusEl = $('.turn-status', ai), listEl = $('.turn-steps', ai);
  if (headline && statusEl && statusEl.textContent !== headline) statusEl.textContent = headline;
  if (!ai._fallbackSteps || !ai._fallbackSteps.length) {
    if (listEl) { listEl.replaceChildren(); listEl.hidden = true; }
    ai._telemetry = Object.assign({}, telemetry || {}, { steps: [] });
    return;
  }
  const steps = normalizeTelemetrySteps(telemetry && telemetry.steps, ai._fallbackSteps);
  ai._telemetry = Object.assign({}, telemetry || {}, { steps });
  if (listEl) listEl.hidden = false;
  renderStepItems(listEl, steps);
}
/* Live processing-step bubble shown while a chat turn or script generation job runs (no fake ETA countdown). */
function loadingBubble(text, sent, file, fallbackSteps = STEPS_MESSAGE, isScriptGen = false) {
  const ai = addBubble(
    'ai',
    '<div class="turn-head"><p class="note turn-status" role="status"></p></div>' +
    '<ol class="turn-steps"></ol>' +
    '<div class="skel" style="width:88%"></div><div class="skel" style="width:62%"></div>'
  );
  const rawRemove = ai.remove;
  ai.remove = () => { stopLoadingTicker(ai); rawRemove(); };
  ai._sent = sent; ai._file = file; ai._fallbackSteps = fallbackSteps; ai._isScriptGen = isScriptGen;
  updateLoadingBubble(ai, { steps: fallbackSteps && fallbackSteps.length ? normalizeTelemetrySteps(null, fallbackSteps) : [] }, text);
  activeLoadingBubbles.add(ai);
  return ai;
}
/* After a temporary failure: put the sent text and file back together, but only when the composer is still empty
   (text and file are one request: never mix new text with an old file or the other way round) */
function giveBackDraft(ai) {
  const input = $('#composerInput');
  if (input.value.trim() || S.chatFile) return;
  if (ai._sent) { input.value = ai._sent; fitComposer(); }
  if (ai._file) { S.chatFile = ai._file; renderChatFile(); }
}
/* `j.error` is read too because some routes answer {"error": "<code>"} instead of {"error_code": ...}. */
const errCode = j => j && (j.error_code || (typeof j.error === 'string' ? j.error : null));
/* One chat turn on the three chat routes (suggest / select-topic / message): same epoch, owner and AbortController
   rules as generateScript. A stale turn (New chat / other account) stays silent: no render, no busy flag. onOk(j) runs
   only for a current turn whose answer belongs to the open session; onFail() runs before the error is shown.
   next (optional) runs right after onOk in the same tick and starts the following step, so the Composer stays busy the whole
   time (it is not enabled in between): used by the file step of a Regenerate. */
function chatTurn(url, init, ai, onOk, onFail, next) {
  const ep = S.chatEpoch, owner = S.user, ctl = new AbortController();
  const stale = () => ep !== S.chatEpoch || S.user !== owner;
  const fail = (code, msg, httpStatus, extra) => { if (stale()) return; setComposerBusy(false); if (onFail) onFail(); handleChatError(ai, code, msg, httpStatus, null, extra); };
  S.chatAbort = ctl; setComposerBusy(true);
  api(url, Object.assign({}, init, { signal: ctl.signal })).then(readJson).then(({ ok, status, j }) => {
    if (stale()) return;
    /* GUESS, waiting for Member 2 to fix the code: a 404 without a code on a chat route means the session is gone (not used by the polling GET).
       Not for the first /suggest: there is no session yet, so a bare 404 there is a missing route, not an expired chat. */
    const goneSession = status === 404 && (url !== URL_SUGGEST || S.chatSessionId);
    if (!ok || !j) { fail(errCode(j) || (goneSession ? 'session_not_found' : null), j && j.message, status, j); return; }
    if (url !== URL_SUGGEST && j.session_id !== S.chatSessionId) { fail('session_mismatch', null); return; }   // answer for another session
    if (next) { S.chatBusy = false; onOk(j); next(); return; }   // flag only, no DOM: the next step's own setComposerBusy(true) finds the button already disabled
    setComposerBusy(false); onOk(j);
  }).catch(() => fail('net', null));
}
export function generateScript(req, again, userMsg = null) {
  const ep = S.chatEpoch, owner = S.user, ctl = new AbortController();
  /* New chat, logout or another login since this turn began. S.user is a new object on every login (and null after
     logout), so comparing the reference also catches logout then login of the same account. */
  const stale = () => ep !== S.chatEpoch || S.user !== owner;
  S.chatAbort = ctl; setComposerBusy(true);
  const editMode = req.editMode === 'edit' ? 'edit' : (req.editMode === 'rewrite' ? 'rewrite' : (again ? 'edit' : 'rewrite'));
  const workingLabel = editMode === 'edit' ? T('script.editing') : (again ? T('script.regenerating') : T('script.generating'));
  if (again === true) setReaderUpdating(true, workingLabel);
  /* `sent` is what a session error gives back to the text box: for Regenerate/Edit the feedback the person typed (blank: nothing), else the first prompt */
  const ai = loadingBubble(workingLabel, again ? (typeof req.feedback === 'string' ? req.feedback : '') : req.txt, null, STEPS_GENERATE, true);
  ai._script = { req, again: again === true, userMsg };   // kept on the bubble so Try again repeats this same mode with the same user message
  ai._userMsg = userMsg || null;
  /* req: sid = chat session, topic = category slug, tplId / tplTitle = picked template (empty when writing freely),
     genTopic = the `topic` field, txt / file = first prompt and file name (only used to name the script) */
  const fd = new FormData();
  fd.append('session_id', req.sid);
  fd.append('topic', req.genTopic);
  fd.append('category', req.tplId ? req.topic : 'free');
  fd.append('duration_min', String(req.dur || 5));
  if (again || req.editMode) fd.append('edit_mode', editMode);
  const typedFeedback = typeof req.feedback === 'string' ? req.feedback.trim() : '';
  const feedback = editMode === 'edit'
    ? typedFeedback
    : (typedFeedback || (again && !req.editMode ? regenerateFeedback('', req.attempt) : ''));
  if (feedback) fd.append('user_feedback', feedback);
  if (editMode === 'edit') {
    const baseText = typeof req.baseScript === 'string' && req.baseScript.trim() ? req.baseScript : latestChatScriptText();
    if (baseText) fd.append('base_script', baseText);
  }
  if (req.msgId) fd.append('client_msg_id', req.msgId);
  /* A stale turn (New chat / other account) stays silent: no render, no busy flag. */
  const fail = (code, msg, httpStatus, limit, extra) => { if (!stale()) { setReaderUpdating(false); setComposerBusy(false); handleChatError(ai, code, msg, httpStatus, limit, extra); } };
  const failFrom = (j, httpStatus) => fail(errCode(j), j && j.message, httpStatus, null, j);
  let tries = 0;
  const poll = id => {
    if (stale()) return;
    if (++tries > Math.ceil(POLL_MAX_MS / pollIntervalMs())) { fail('poll_timeout', null); return; }
    api('/api/generate-script/' + id, { signal: ctl.signal }).then(readJson).then(({ ok, status: httpStatus, j }) => {
    if (stale()) return;
    if (!ok || !j || j.status === 'failed') { failFrom(j, httpStatus); return; }
    if (j.status !== 'completed') {
      const stageTxt = (j.status === 'extracting' ? T('script.extracting') : j.status === 'moderating' ? T('script.checking') : workingLabel) + ' (' + (j.progress || 0) + '%)';
      updateLoadingBubble(ai, j, stageTxt);
      S.chatPollTimer = setTimeout(() => poll(id), pollIntervalMs()); return;
    }
    const res = j.result || {}, text = res.script || '';
    /* The AI's Script Title names both the saved script and the Script Bubble; without one (older backend, rejected title)
       we keep the old naming. The Topic label moves to the Script Bubble note, see fillScriptBubble. */
    const fallback = req.tplTitle || titleFrom(req.txt, req.file, req.topic);
    const title = pickScriptTitle(res, fallback, CONFIG.SCRIPT_TITLE_MAX_CHARS), cardName = title;
    ai._script = { title, cardName, text, topic: req.topic, duration_min: res.duration_min || req.dur || 5, source: res.source || (req.tplId ? 'template' : 'llm'),
      template_id: res.template_id || null, models_used: res.models_used || [], citations: res.citations || [], warnings: res.warnings || [], req };
    fillScriptBubble(ai, ai._script);
    recordChatMessage({ role: 'ai', script: ai._script, bubble: ai });
    S.chatHasScript = true; S.chatStage = 'generated'; dropGenerateButton(); setComposerBusy(false); persistChatSession(); revealBubble(ai);   // setComposerBusy syncs the button: Send becomes Regenerate here. A failed run never reaches here, so it keeps the earlier stage
    openReader(ai._script, { silent: true });   // auto-open or update the side-by-side Draft Canvas
    }).catch(() => fail('net', null));
  };
  api('/api/generate-script', { method: 'POST', body: fd, signal: ctl.signal }).then(readJson).then(({ res, ok, status: httpStatus, j }) => {
    if (stale()) return;
    const waitS = httpStatus === 429 ? parseRetryAfterS(j, res.headers && res.headers.get('Retry-After')) : 0;
    if (waitS > 0) {
      const limit = { left: waitS, reason: j && j.reason };
      startBlock(limit.reason, waitS, again === true);   // before fail(), so the new Try again button is drawn locked
      fail(errCode(j), j && j.message, httpStatus, limit);
      return;
    }
    if (!ok || !j || !j.job_id) { failFrom(j, httpStatus); return; }
    updateLoadingBubble(ai, j);
    poll(j.job_id);
  }).catch(() => fail('net', null));
}
/* Composer text box: when short it is exactly as tall as the buttons beside it (attach / send), grows
   line by line as the text gets longer, up to 5.5 lines (then it scrolls inside). The arrow at the top
   right of the composer folds it back to the button height (arrow points down) and unfolds it again to
   fit the text, at most 5.5 lines (arrow points up). The arrow only shows when the text is taller than
   that short box, the only time folding changes anything. */
let composerTrack = null, composerObserver = null, composerSpellcheck = null;
function renderComposerMarks() {
  const input = $('#composerInput'), backdrop = $('#composerBackdrop');
  backdrop.replaceChildren();
  if (!composerTrack?.items.length) {
    if (composerSpellcheck !== null) { input.spellcheck = composerSpellcheck; composerSpellcheck = null; }
    return;
  }
  if (composerSpellcheck === null) { composerSpellcheck = input.spellcheck; input.spellcheck = false; }
  const style = getComputedStyle(input);
  for (const name of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontStretch', 'lineHeight', 'letterSpacing', 'tabSize', 'wordSpacing', 'textTransform', 'textIndent', 'whiteSpace', 'scrollbarGutter', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing']) backdrop.style[name] = style[name];
  const items = composerTrack.items.map(item => ({ ...item, start: Array.from(input.value.slice(0, item.start)).length, end: Array.from(input.value.slice(0, item.end)).length }));
  for (const segment of window.ScriptCheck.buildSegments(input.value, items)) {
    if (!segment.findings.length) { backdrop.appendChild(document.createTextNode(segment.text)); continue; }
    const span = document.createElement('span'); span.className = 'sc-m sc-g-unsafe'; span.textContent = segment.text; backdrop.appendChild(span);
  }
  backdrop.appendChild(document.createTextNode('\u200b'));
  backdrop.scrollTop = input.scrollTop; backdrop.scrollLeft = input.scrollLeft;
}
function setComposerMarks(items) {
  const input = $('#composerInput');
  composerTrack = items.length ? { items, lastValue: input.value } : null;
  if (!composerObserver) {
    composerObserver = new ResizeObserver(() => { if (composerTrack) renderComposerMarks(); });
    composerObserver.observe(input);
    input.addEventListener('scroll', () => { const backdrop = $('#composerBackdrop'); backdrop.scrollTop = input.scrollTop; backdrop.scrollLeft = input.scrollLeft; });
    input.addEventListener('input', () => {
      if (!composerTrack) return;
      composerTrack.items = window.ScriptCheck.trackEdit(composerTrack.lastValue, input.value, composerTrack.items).items;
      composerTrack.lastValue = input.value;
      if (!composerTrack.items.length) composerTrack = null;
      renderComposerMarks();
    });
  }
  renderComposerMarks();
}
const COMPOSER_MAX_LINES = 5.5;
export function fitComposer() {
  const ta = $('#composerInput'), fold = $('#composerFold'); if (!ta) return;
  if (!ta.value && composerTrack) setComposerMarks([]);
  const st = getComputedStyle(ta), line = parseFloat(st.lineHeight) || 22;
  const pad = parseFloat(st.paddingTop) + parseFloat(st.paddingBottom), edge = parseFloat(st.borderTopWidth) + parseFloat(st.borderBottomWidth);
  // measure the text alone (height 0) with the height transition off, then put the old height back so
  // the transition runs from where the box is now, not from 0 (that would flicker on every key)
  const prev = ta.offsetHeight;
  ta.style.transition = 'none'; ta.style.height = '0px';
  const text = ta.scrollHeight - pad;
  ta.style.height = prev + 'px'; void ta.offsetHeight; ta.style.transition = '';
  const btn = $('#attachBtn'), maxLines = Number(CONFIG.COMPOSER_MAX_LINES) || COMPOSER_MAX_LINES;
  const lo = Math.max(line, ((btn && btn.offsetHeight) || 44) - pad - edge), hi = maxLines * line;
  const open = Math.min(hi, Math.max(lo, text));
  const tall = text > lo + 1;
  if (!tall) S.composerFolded = false;                           // nothing to fold any more
  ta.style.height = ((S.composerFolded ? lo : open) + pad + edge) + 'px';
  fold.hidden = !tall;
  fold.classList.toggle('up', !!S.composerFolded);
  fold.setAttribute('aria-expanded', String(!S.composerFolded));
  fold.setAttribute('aria-label', T(S.composerFolded ? 'script.unfold' : 'script.fold'));
  fold.title = fold.getAttribute('aria-label');
}
export function toggleComposerFold() {
  S.composerFolded = !S.composerFolded;
  fitComposer();
  if (!S.composerFolded) { const ta = $('#composerInput'); ta.scrollTop = ta.scrollHeight; }
}
/* Validate a picked file by its extension (Windows often gives .md an empty MIME type, so type is not trusted).
   Returns {ok: true} or {ok: false, key: <i18n key of the message>}. */
export function validateChatFile(file) {
  const dot = file.name.lastIndexOf('.'), ext = dot < 0 ? '' : file.name.slice(dot).toLowerCase();
  const limits = fileLimits();
  if (!Object.hasOwn(limits, ext)) return { ok: false, key: 'script.errFileType' };
  if (file.size > limits[ext].max) return { ok: false, key: 'script.errFileBig' };
  if (file.size < limits[ext].min) return { ok: false, key: 'script.errFileSmall' };
  return { ok: true };
}
/* #composerFileInput change handler (main.js binds it). The input is reset so picking the same file again still fires. */
export function onComposerFile(e) {
  const f = e.target.files && e.target.files[0]; e.target.value = '';
  if (!f) return;
  const v = validateChatFile(f);
  if (!v.ok) { showErr($('#composerError'), T(v.key)); return; }
  const dot = f.name.lastIndexOf('.'), ext = dot < 0 ? '' : f.name.slice(dot).toLowerCase();
  if ((ext === '.md' || ext === '.txt') && typeof f.arrayBuffer === 'function' && typeof TextDecoder === 'function') {
    const token = {}; S.chatFileCheck = token;
    f.arrayBuffer().then(buf => {
      if (S.chatFileCheck !== token) return;
      S.chatFileCheck = null;
      let decoded = '';
      try { decoded = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (_) {
        showErr($('#composerError'), T('script.errFileEncoding')); return;
      }
      if (!decoded.trim()) { showErr($('#composerError'), T('script.errFileSmall')); return; }
      const maxWords = Number(CONFIG.MAX_TEXT_FILE_WORDS) || 15000;
      if (wordsOf(decoded) > maxWords) { showErr($('#composerError'), T('script.errFileWords')); return; }
      clearErr($('#composerError')); S.chatFile = { name: f.name, size: f.size, raw: f }; renderChatFile();
    }).catch(() => { if (S.chatFileCheck === token) S.chatFileCheck = null; });
    return;
  }
  S.chatFileCheck = null;
  clearErr($('#composerError')); S.chatFile = { name: f.name, size: f.size, raw: f }; renderChatFile();
}
/* Step 1: ask for topic cards. While picking_topic, new text or a new file asks again and the new cards replace the old.
   depends on Member 2 confirming what session_id does on /suggest: the one line that sends it is marked below, so
   switching to another rule (for example dropping it) is a one-line change. */
function sendSuggest(txt, file, msgId, userMsg = null) {
  const fd = new FormData(), ai = loadingBubble(T('script.analyzingTopic'), txt, file, null, false);
  ai._userMsg = userMsg;
  fd.append('category', $('#composerTopic').value); fd.append('duration_min', $('#composerDuration').value);
  if (txt) fd.append('prompt', txt);
  if (file) fd.append('file', file.raw, file.name);
  if (msgId) fd.append('client_msg_id', msgId);
  if (S.chatSessionId) fd.append('session_id', S.chatSessionId);   // <- the session_id decision (Q11a)
  lockSetup(true);   // locked from the moment the values are read, so they cannot change while /suggest runs
  const keepLocked = (S.chatHistory || []).some(m => m && m.script);
  const unlock = () => { if (!S.chatSessionId && !keepLocked) lockSetup(false); };   // a failed first /suggest leaves no session: unlock again unless continuing New version
  chatTurn(URL_SUGGEST, { method: 'POST', body: fd }, ai, j => {
    if (!j.session_id) { unlock(); handleChatError(ai, 'bad_response', null); return; }
    const old = S.chatSeed || {}, list = Array.isArray(j.suggestions) ? j.suggestions.filter(t => t && t.template_id && t.topic) : [];
    S.chatSessionId = j.session_id; S.chatStage = 'picking_topic'; S.assistantTurn = 0; S.canGenerateNow = false;
    lockSetup(true); setSessionFiles(j.files_loaded);
    S.chatSeed = { prompt: txt || old.prompt || '', fileName: file ? file.name : old.fileName || '', needsTopic: false };
    if (S.chatCards) {
      const oldCards = S.chatCards;
      S.chatHistory = S.chatHistory.filter(m => m.bubble !== oldCards);
      oldCards.remove();
    }
    S.chatCards = ai;
    renderTopicCards(ai, list, j.recommend_free_topic === true);
    recordChatMessage({
      role: 'ai',
      topics: {
        suggestions: list.map(t => ({
          template_id: t.template_id,
          topic: t.topic,
          duration_min: Number.isFinite(Number(t.duration_min)) ? Number(t.duration_min) : 0,
        })),
        recommend_free_topic: j.recommend_free_topic === true,
        picked: false,
        picked_template_id: null,
      },
      bubble: ai,
    });
    persistChatSession();
  }, unlock);
}
function topicButton(tpl, title, meta, primary) {
  const b = document.createElement('button'), t = document.createElement('span');
  b.type = 'button'; b.className = 'btn tcard' + (primary ? ' btn-primary' : ''); b.setAttribute('data-a', 'topic'); b._tpl = tpl;
  t.className = 'tc-t'; t.textContent = title; b.appendChild(t);
  if (meta) { const m = document.createElement('span'); m.className = 'tc-m'; m.textContent = meta; b.appendChild(m); }
  return b;
}
/* One button per suggestion (as many as the server sent) plus Write freely, always styled as the primary blue button */
function renderTopicCards(ai, list, recommendFree, opts = {}) {
  const { animate = true, disabled = false, picked = false, pickedTemplateId = null } = opts;
  stopLoadingTicker(ai);
  ai.innerHTML = '<div class="who">' + IC.ai + '<span>' + esc(T('script.assistant')) + '</span></div><p class="note"></p><div class="tcards"></div>';
  $('.note', ai).textContent = T(list.length ? 'script.pickTopic' : 'script.noTopics');
  const box = $('.tcards', ai);
  list.forEach(t => box.appendChild(topicButton({ template_id: t.template_id, topic: t.topic }, t.topic, t.duration_min ? t.duration_min + ' ' + T('script.min') : '')));
  box.appendChild(topicButton({ template_id: null, topic: null }, T('script.writeFreely'), '', true));
  if (disabled || picked) {
    $$('[data-a=topic]', box).forEach(b => {
      b.disabled = true;
      if (picked && (b._tpl.template_id || null) === (pickedTemplateId || null)) {
        b.classList.add('picked');
        b.setAttribute('aria-pressed', 'true');
      }
    });
  }
  if (animate) revealBubble(ai);
}
/* Step 2: the clicked card locks every card at once (no double click, no second pick); a failed call unlocks them again. */
function pickTopic(btn) {
  if (S.chatBusy || S.chatStage !== 'picking_topic') return;
  const cardsBubble = btn.closest('.bubble');
  const all = $$('[data-a=topic]', btn.closest('.tcards')), tpl = btn._tpl, ai = loadingBubble(T('script.preparingCoach'), '', null, null, false);
  all.forEach(x => { x.disabled = true; }); btn.classList.add('picked'); btn.setAttribute('aria-pressed', 'true');
  chatTurn(URL_SELECT, { method: 'POST', json: { session_id: S.chatSessionId, template_id: tpl.template_id } }, ai, j => {
    const topicItem = S.chatHistory.find(m => m.topics && (m.bubble === cardsBubble || m.bubble === S.chatCards));
    if (topicItem) {
      topicItem.topics.picked = true;
      topicItem.topics.picked_template_id = tpl.template_id;
    }
    if (j.topic_clear === false) {
      S.chatSeed = Object.assign({}, S.chatSeed || { prompt: '', fileName: '' }, { needsTopic: true });
    } else if (!tpl.template_id && typeof j.inferred_topic === 'string' && j.inferred_topic.trim()) {
      S.chatSeed = Object.assign({}, S.chatSeed || { prompt: '', fileName: '' }, {
        prompt: j.inferred_topic.trim(),
        needsTopic: false,
      });
    }
    S.selectedTemplate = tpl; S.chatStage = 'gathering'; renderGatherBubble(ai, j); persistChatSession();
  }, () => { all.forEach(x => { x.disabled = false; }); btn.classList.remove('picked'); btn.removeAttribute('aria-pressed'); });
}
/* Turn 1 (`assistant_turn === 1`, `can_generate === false`) shows only the highlighted question (no Generate button).
   From Turn 2 onward, every gathering reply renders its own "Generate now if you do not want to provide more information"
   button (kept across later Turn 2+ replies until the first script finishes). */
function renderGatherBubble(ai, j, opts = {}) {
  const { animate = true, record = true, allowButton = true } = opts;
  stopLoadingTicker(ai);
  let turn = Number(j.assistant_turn);
  if (record) {
    if (Number.isFinite(turn)) S.assistantTurn = turn;
    if (typeof j.can_generate === 'boolean') S.canGenerateNow = j.can_generate;
    else if (S.assistantTurn >= 2) S.canGenerateNow = true;
    turn = S.assistantTurn;
  }
  const withBtn = allowButton && shouldShowGenerateButton({
    hasScript: S.chatHasScript,
    assistantTurn: turn,
    canGenerate: j.can_generate,
  });
  ai.innerHTML = '<div class="who">' + IC.ai + '<span>' + esc(T('script.assistant')) + '</span></div><p class="reply"></p>' +
    (withBtn ? '<div class="acts"><button class="btn btn-sm gen-now-btn" type="button" data-a="generate"></button></div>' : '');
  $('.reply', ai).innerHTML = formatReplyMarkup(j.reply_message || '');
  if (withBtn) {
    const g = $('[data-a=generate]', ai);
    g.textContent = T('script.generateNow');
    g.classList.toggle('btn-primary', j.ready_to_generate === true);
    g.disabled = S.chatBusy === true || !!activeBlock(false);
    S.chatGenBtns.push(g);
  }
  if (record) {
    recordChatMessage({
      role: 'ai',
      gather: {
        reply_message: j.reply_message || '',
        assistant_turn: S.assistantTurn,
        can_generate: S.canGenerateNow,
        ready_to_generate: j.ready_to_generate === true,
      },
      bubble: ai,
    });
  }
  if (animate) revealBubble(ai);
}
/* Step 3: Turn 2+ message turn. Normal gathering turns submit an async step-tracked job (`POST /api/script-chat/message/jobs`)
   and poll `GET /api/script-chat/jobs/{id}` so live steps (including `compacting_context`) and +10s-buffered ETA update smoothly.
   When `regenFeedback` is a string (the hidden file step right before a Regenerate), synchronous `/message` runs and chains
   straight into `startGenerate(regenFeedback)` with the same busy Composer. */
function sendMessage(txt, file, regenFeedback, msgId, userMsg = null, editMode = 'edit') {
  const regen = typeof regenFeedback === 'string';
  const fd = new FormData(), ai = loadingBubble(file ? T('script.extracting') : T('script.thinking'), regen ? regenFeedback : txt, file, STEPS_MESSAGE, false);
  ai._userMsg = userMsg;   // on this /message bubble only: once the file is accepted, the script run after it keeps the user bubble
  if (regen) {
    ai._regen = true;
    fd.append('session_id', S.chatSessionId);
    if (file) fd.append('file', file.raw, file.name);
    if (msgId) fd.append('client_msg_id', msgId);
    chatTurn(URL_MESSAGE, { method: 'POST', body: fd }, ai, j => {
      setSessionFiles(j.files_loaded);
      persistChatSession();
      ai.remove();
    }, null, () => startGenerate(regenFeedback, null, msgId, editMode));
    return;
  }
  fd.append('session_id', S.chatSessionId);
  if (txt) fd.append('message', txt);
  if (file) fd.append('file', file.raw, file.name);
  if (msgId) fd.append('client_msg_id', msgId);
  const ep = S.chatEpoch, owner = S.user, ctl = new AbortController();
  const stale = () => ep !== S.chatEpoch || S.user !== owner;
  const fail = (code, msg, httpStatus, extra) => { if (!stale()) { setComposerBusy(false); handleChatError(ai, code, msg, httpStatus, null, extra); } };
  S.chatAbort = ctl; setComposerBusy(true);
  const finishTurn = res => {
    if (!res || res.session_id !== S.chatSessionId) { fail('session_mismatch', null); return; }
    if (S.chatHasScript !== true) S.chatStage = 'gathering';
    if (typeof res.updated_topic === 'string' && res.updated_topic.trim()) {
      S.chatSeed = Object.assign({}, S.chatSeed || { prompt: '', fileName: '' }, {
        prompt: res.updated_topic.trim(),
        needsTopic: false,
      });
    } else if (txt && S.chatSeed && S.chatSeed.needsTopic === true) {
      S.chatSeed = Object.assign({}, S.chatSeed, { prompt: txt, needsTopic: false });
    }
    setSessionFiles(res.files_loaded);
    setComposerBusy(false);
    renderGatherBubble(ai, res);
    persistChatSession();
  };
  let tries = 0, netRetries = 0;
  const poll = id => {
    if (stale()) return;
    if (++tries > Math.ceil(POLL_MAX_MS / pollIntervalMs())) { fail('poll_timeout', null); return; }
    api(URL_CHAT_JOBS + id, { signal: ctl.signal }).then(readJson).then(({ ok, status: httpStatus, j }) => {
      if (stale()) return;
      netRetries = 0;
      if (!ok || !j || j.status === 'failed') { fail(errCode(j), j && j.message, httpStatus, j); return; }
      if (j.status !== 'completed') {
        const pct = Number.isFinite(Number(j.progress)) ? ' (' + Math.round(Number(j.progress)) + '%)' : '';
        updateLoadingBubble(ai, j, stepLabel(j.stage || 'analyzing_with_llm') + '...' + pct);
        S.chatPollTimer = setTimeout(() => poll(id), pollIntervalMs());
        return;
      }
      finishTurn(j.result || j);
    }).catch(() => {
      if (stale()) return;
      if (++netRetries <= 2) { S.chatPollTimer = setTimeout(() => poll(id), pollIntervalMs()); return; }
      fail('net', null);
    });
  };
  api(URL_MESSAGE_JOBS, { method: 'POST', body: fd, signal: ctl.signal }).then(readJson).then(({ ok, status: httpStatus, j }) => {
    if (stale()) return;
    const goneSession = httpStatus === 404 && S.chatSessionId && errCode(j) !== 'job_not_found';
    if (!ok || !j) { fail(errCode(j) || (goneSession ? 'session_not_found' : null), j && j.message, httpStatus, j); return; }
    if (j.status === 'completed' && j.result) { finishTurn(j.result); return; }
    if (!j.job_id) { fail('bad_response', null, httpStatus, j); return; }
    updateLoadingBubble(ai, j, stepLabel(j.stage || 'moderating') + '...');
    poll(j.job_id);
  }).catch(() => fail('net', null));
}
/* The request body of a script run, built from the session state (never from an earlier script's req).
   `topic` is the template id when one was picked, else the free-topic text; `category` is always the slug chosen in the Category select. */
function buildGenerateReq() {
  const sel = S.selectedTemplate || { template_id: null, topic: null }, seed = S.chatSeed || {}, category = $('#composerTopic').value;
  return { sid: S.chatSessionId, topic: category, tplId: sel.template_id, tplTitle: sel.topic || '', dur: +$('#composerDuration').value || 5,
    genTopic: sel.template_id || freeTopicText(seed.prompt, seed.fileName, category), txt: seed.prompt || '', file: seed.fileName ? { name: seed.fileName } : null };
}
const canGenerate = () => !S.chatBusy && ((S.chatStage === 'gathering' && S.canGenerateNow === true) || S.chatStage === 'generated');
/* Step 4: Generate Script button (in the reply bubble) or keyword; after a script, the Composer's Regenerate button. Once the session
   has a script this is a Regenerate and `feedback` (text typed in the Composer, may be blank) goes to the backend; the first run ignores it. Each Regenerate gets its own attempt number, so a
   blank one still writes a new version (the backend caches by feedback text; typed text that repeats an old one may return the old script). */
function startGenerate(feedback, userMsg = null, msgId = null, editMode = null) {
  if (!canGenerate()) return;
  const req = buildGenerateReq();
  if (S.chatHasScript !== true) { generateScript(req, false); return; }
  S.chatRegenCount += 1;
  persistChatSession();
  const effectiveMsgId = msgId || (userMsg && userMsg.id) || null;
  const resolvedMode = editMode === 'rewrite' ? 'rewrite' : 'edit';
  generateScript(
    Object.assign(req, {
      feedback: typeof feedback === 'string' ? feedback.trim() : '',
      attempt: S.chatRegenCount,
      msgId: effectiveMsgId,
      editMode: resolvedMode,
      baseScript: resolvedMode === 'edit' ? latestChatScriptText() : '',
    }),
    true,
    userMsg
  );
}
/* Edit the current script once the session has a draft (button `#composerSend` and Enter):
   requires a valid edit instruction (or attached file) and preserves unchanged sections. */
function regenerateFromComposer() {
  if (!canGenerate() || rejectBlocked(true)) return;
  const input = $('#composerInput'), err = $('#composerError'), txt = input.value.trim(), file = S.chatFile;
  const inputCheck = classifyRegenerateInput({ text: txt, hasFile: !!file });
  if (!inputCheck.ok) {
    const key = inputCheck.reason === 'gibberish'
      ? 'script.regenRefuseGibberish'
      : (inputCheck.reason === 'no_request' ? 'script.regenRefuseNoRequest' : 'script.regenRefuseEmpty');
    renderCoachNoticeBubble(T(key));
    return;
  }
  if (rejectLong(txt, err, { asCoachReply: true })) return;
  if (!validateMeaningfulText(txt, { hasFile: !!file }).ok) {
    renderCoachNoticeBubble(T('script.errGibberish'));
    return;
  }
  clearErr(err);
  let message = null;
  if (txt || file) {
    message = { id: makeClientMsgId(), role: 'me', text: txt, topic: $('#composerTopic').value, duration_min: +$('#composerDuration').value || 5, file_name: file ? file.name : null };
    message.bubble = renderUserMessage(message, true);
    recordChatMessage(message);
    input.value = ''; S.chatFile = null; renderChatFile(); S.composerFolded = false; fitComposer();
  }
  if (file) sendMessage('', file, txt, message && message.id, message, 'edit');
  else startGenerate(txt, message, message && message.id, 'edit');
}
/* Secondary action (`#composerNewVersion`): start a fresh script on a new topic while keeping
   the current Category and Duration locked. Resets the previous session completely, asks the user
   for their new topic (or immediately runs `/suggest` if they already typed one), and then suggests
   templates / Write Freely purely from the new prompt. */
export function startNewVersion() {
  if (S.chatBusy || S.chatHasScript !== true || rejectBlocked(false)) return;
  const input = $('#composerInput'), err = $('#composerError'), txt = input ? input.value.trim() : '', file = S.chatFile;
  if (txt) {
    if (rejectLong(txt, err, { asCoachReply: true })) return;
    if (!validateMeaningfulText(txt, { hasFile: !!file }).ok) {
      renderCoachNoticeBubble(T('script.errGibberish'));
      return;
    }
  }
  clearErr(err);

  // Drop the prior session completely so zero old topic/notes/draft can leak, while keeping Category + Duration locked.
  S.chatSessionId = null;
  S.chatHasScript = false;
  S.chatStage = 'idle';
  S.selectedTemplate = null;
  S.canGenerateNow = false;
  S.assistantTurn = 0;
  S.chatRegenCount = 0;
  S.chatCards = null;
  S.chatSeed = { prompt: '', fileName: '', needsTopic: false };
  setSessionFiles([]);
  clearChatSession(S.user && S.user.id);
  syncComposerAction();
  lockSetup(true);

  if (txt || file) {
    const msg = { id: makeClientMsgId(), role: 'me', text: txt, topic: $('#composerTopic').value, duration_min: +$('#composerDuration').value || 5, file_name: file ? file.name : null };
    msg.bubble = renderUserMessage(msg, true);
    recordChatMessage(msg);
    if (input) input.value = '';
    S.chatFile = null; renderChatFile(); S.composerFolded = false; fitComposer();
    sendSuggest(txt, file, msg.id, msg);
    return;
  }

  const catName = topicLabel($('#composerTopic').value);
  const durMin = $('#composerDuration').value || '5';
  renderCoachNoticeBubble(T('script.newVersionAskTopic', { category: catName, duration: durMin }));
  if (input) input.focus();
}
const _newVerBtn = $('#composerNewVersion');
if (_newVerBtn) _newVerBtn.onclick = startNewVersion;
/* Shows the too-long error (NFC character limit or word limit) and returns true without clearing the user's draft. */
function rejectLong(txt, err, opts = {}) {
  const check = validateTurnText(txt, { maxWords: CONFIG.COMPOSER_MAX_WORDS, maxChars: CONFIG.MAX_TURN_TEXT_CHARS });
  if (check.ok) return false;
  const maxStr = check.limit.toLocaleString('en-US');
  const key = check.reason === 'chars' ? 'script.errLongChars' : 'script.errLong';
  showErr(err, T(key, { max: maxStr }));
  if (opts.asCoachReply) {
    const replyKey = check.reason === 'chars' ? 'script.regenRefuseTooLongChars' : 'script.regenRefuseTooLongWords';
    renderCoachNoticeBubble(T(replyKey, { max: maxStr }));
  }
  return true;
}
export function sendChat() {
  if (S.chatBusy) return;
  if (S.chatHasScript === true) { regenerateFromComposer(); return; }   // before the empty-box check and the keywords: the button is Regenerate now
  const txt = $('#composerInput').value.trim(), err = $('#composerError'), file = S.chatFile;
  if (!txt && !file) return;
  if (rejectLong(txt, err)) return;
  if (!validateMeaningfulText(txt, { hasFile: !!file }).ok) {
    renderCoachNoticeBubble(T('script.errGibberish'));
    return;
  }
  const talking = S.chatStage === 'gathering' || S.chatStage === 'generated';
  const keyword = canTriggerGenerateKeyword({ stage: S.chatStage, hasScript: S.chatHasScript, canGenerateNow: S.canGenerateNow, hasFile: !!file, text: txt });
  if (keyword && rejectBlocked(false)) return;
  clearErr(err);
  const message = { id: makeClientMsgId(), role: 'me', text: txt, topic: $('#composerTopic').value, duration_min: +$('#composerDuration').value || 5, file_name: file ? file.name : null };
  message.bubble = renderUserMessage(message, true);
  recordChatMessage(message);
  $('#composerInput').value = ''; S.chatFile = null; renderChatFile();
  S.composerFolded = false; fitComposer();   // back to one short line
  if (keyword) startGenerate();
  else if (talking) sendMessage(txt, file, undefined, message.id, message);
  else sendSuggest(txt, file, message.id, message);   // idle, or picking_topic (asks again, see sendSuggest)
}
/* The reader window (openReader) lives in screens/script_reader.js. */
/* Save from a chat bubble or the reader menu; the chat copy remembers the saved id. `askName`: the chat bubble's
   Save script first opens the name box (Done / Cancel); the reader menu saves under the name the card shows. */
export function saveChatScript(sc, askName) {
  saveScriptAs(sc, askName, askName ? { okLabel: T('common.done') } : undefined).then(j => {
    if (j) {
      sc.savedId = j.id;
      sc.title = sc.cardName = j.title;
      renameChatScript(j.id, j.title);
      if (S.readerScript === sc) syncDraftMeta(sc);
      persistChat();
    }
  });
}
/* A chat script was edited in the reader: redraw its card and keep the change in localStorage. */
export function refreshChatScript(sc) {
  const item = S.chatHistory.find(m => m.script === sc);
  if (item && item.bubble) { fillScriptBubble(item.bubble, sc); popIn($('.fcard', item.bubble)); }
  persistChat();
}
export function onChatAction(e) {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const a = b.getAttribute('data-a');
  if (a === 'topic') { pickTopic(b); return; }
  if (a === 'new-chat-cat') {
    const targetCat = b.getAttribute('data-cat');
    startNewChat();
    if (targetCat && Object.hasOwn(TOPICS, targetCat)) {
      const sel = $('#composerTopic');
      sel.value = targetCat;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const input = $('#composerInput');
    if (input) input.focus();
    return;
  }
  if (a === 'generate') { if (S.chatHasScript !== true && !rejectBlocked(false)) startGenerate(); return; }   // before the _script check: a gathering bubble has none
  const sc = b.closest('.bubble')._script;
  if (!sc) return;
  if (a === 'view') {
    b.focus();   // some browsers do not focus a button on click; openModal stores document.activeElement as the opener to return to
    openReader(sc);
  } else if (a === 'retry') {
    if (S.chatBusy || !sc.req || rejectBlocked(sc.again === true)) return;
    const input = $('#composerInput');
    /* A draft given back by a refused Regenerate leaves the box when it is sent unchanged; edited text or a new File Chip keeps it */
    if (sc.again === true && sc.req.feedback && !S.chatFile && input.value.trim() === sc.req.feedback) { input.value = ''; fitComposer(); }
    /* A 429 takes the feedback bubble out of the chat: show and record it again, only when it is not there already */
    const userMsg = sc.userMsg;
    if (userMsg && !S.chatHistory.includes(userMsg)) { userMsg.bubble = renderUserMessage(userMsg, true); recordChatMessage(userMsg); }
    generateScript(sc.req, sc.again === true, userMsg);   // same mode as the failed turn: a first run stays a first run
  } else if (a === 'save') saveChatScript(sc, true);   // the bubble's Save script asks for a name first
  else runScriptAction(sc, a);   // practice, copy, download (shared with the reader menu)
}
/* ---------- Rate limit waits of Generate Script and Regenerate (Issue #121) ----------
   After a 429 the browser holds the refused runs until the wait is over; the server stays the judge. Two slots (Regenerate only,
   every script run), so a short job_running wait never shortens a long Regenerate one. Memory only: gone on reload. */
/* The wait holding a run of this mode ({left, reason}), or null. A Regenerate is held by the slot that ends last. */
function activeBlock(again) {
  const slots = again ? [S.chatRegenBlock, S.chatAllBlock] : [S.chatAllBlock];
  const last = slots.filter(Boolean).sort((a, b) => b.until - a.until)[0];
  const left = last ? secondsLeft(last.until, Date.now()) : 0;
  return left > 0 ? { left, reason: last.reason } : null;
}
function waitText(key, block) {
  return T(key, { wait: formatRetryWait(block.left) });
}
function startBlock(reason, seconds, again) {
  if (S.chatBlockOwner !== S.user) clearBlocks();
  const slot = rateLimitScope(reason, again) === 'all' ? 'chatAllBlock' : 'chatRegenBlock';
  const until = Date.now() + seconds * 1000;
  if (!S[slot] || until > S[slot].until) S[slot] = { until, reason };
  S.chatBlockOwner = S.user;
  if (S.chatBlockTimer === null) S.chatBlockTimer = setInterval(tickBlocks, BLOCK_TICK_MS);
  paintBlocks();
}
function clearBlocks() {
  clearInterval(S.chatBlockTimer);
  Object.assign(S, NO_BLOCK);
}
/* Time left comes from the timestamps, so a throttled background tab catches up on its next tick. */
function tickBlocks() {
  if (S.chatBlockOwner !== S.user) clearBlocks();   // logged out or another account
  dropBlockError();
  if (!activeBlock(true)) clearBlocks();   // true looks at both slots
  paintBlocks();
}
/* Every control a wait holds: the Composer's button and hint line, all Generate Buttons and each Try again button. */
function paintBlocks() {
  syncComposerAction();
  syncGenerateButtons();
  syncRetryButtons();
}
/* True, with the wait shown under the Composer (and as a coach reply bubble on Regenerate refusal), when a run of this mode is held.
   Callers stop before anything is cleared or sent. */
function rejectBlocked(again) {
  const block = activeBlock(again);
  if (!block) return false;
  const text = waitText(rateLimitTextKey(block.reason), block);
  showErr($('#composerError'), text);
  S.chatBlockError = { text, again };
  if (again) renderCoachNoticeBubble(rateLimitChatReply(block));
  return true;
}
/* Removes the message of rejectBlocked once its wait is over; any other Composer error stays. */
function dropBlockError() {
  const shown = S.chatBlockError;
  if (!shown || activeBlock(shown.again)) return;
  const err = $('#composerError');
  if (err.textContent === shown.text) clearErr(err);
  S.chatBlockError = null;
}
RENDER.scriptStudio = function () {
  fillTopicSelect();
  $('#chatResetBtn').onclick = () => startNewChat();   // property, not addEventListener: running RENDER again never stacks handlers
  if (S.user && S.user !== S.chatOwner) {   // new login (any account): no session carry-over, the stored chat of THIS user comes back
    if (S.chatBlockOwner !== S.user) clearBlocks();
    S.chatOwner = S.user; startNewChat({ restore: true });
  }
  fitComposer();   // the screen is visible now (nav.js activates it before RENDER): match the box height to the text again
};
