import { T, TOPICS } from '../i18n.js';
import { openConfirmDialog } from '../modals/confirm.js';
import { go } from '../nav.js';
import { discardPracticeReport, flatModel, paintFlatMarks, practiceLocked, practiceNow } from '../screens/practice.js';
import { patchSavedScript } from '../screens/saved_scripts.js';
import { canJumpToChatMessage, jumpToChatMessage, refreshChatScript, saveChatScript } from '../screens/script_studio.js';
import {
  alignParagraphSentences,
  formatCitationPill,
  formatCitationSourceLabel,
  splitScriptParagraphs,
} from '../screens/script_studio_state.js';
import { CONFIG, S } from '../state.js';
import { caretToStart, editedText, fillParagraphs, guardTitle, popIn, popOut, setEditable, showSavedTick, toast } from '../ui.js';
import { $, $$, clearErr, showErr, wordsOf } from '../utils.js';

/* ---------- Script Draft Canvas (ChatGPT-style right split-pane on desktop, full sheet on mobile):
   Shows a script beside the chat, edits it in place, renders Gemini-style sentence citations with
   hover/tap popovers & side-by-side click-to-jump to chat, and exposes 1-click Save / Copy / Download / Practice.
   A chat script is edited only in this browser (localStorage); a saved script is edited in the database. ---------- */

const MOBILE_SHEET_MAX_W = 960;
const isMobileSheet = () => (window.innerWidth || 1024) <= MOBILE_SHEET_MAX_W;

let readerTrack = null;
function clearReaderMarks() {
  readerTrack = null;
  if (window.CSS && CSS.highlights) ['unsafe'].forEach(group => CSS.highlights.delete('scr-' + group));
}
export function markReaderRejected(sc, text, findings) {
  if (!isOpen() || S.readerScript !== sc || (draft ? editedText($('#mrBody')) : sc.text) !== text) return false;
  clearReaderMarks();
  const items = window.ScriptCheck.flatOffsets(text, findings), model = flatModel($('#mrBody'));
  readerTrack = { items, lastText: model.text };
  return paintFlatMarks($('#mrBody'), 'scr-', items);
}
let draft = null;   // { title, text } while editing; null when not editing
let citePop = null;
let citeAnchor = null;
let citeCloseTimer = null;
let citeEventsBound = false;

const fmtPage = n => T('script.page', { n });

function cancelCiteClose() {
  if (citeCloseTimer) { clearTimeout(citeCloseTimer); citeCloseTimer = null; }
}
function scheduleCiteClose() {
  cancelCiteClose();
  citeCloseTimer = setTimeout(() => closeCitePopover(false), 140);
}
function ensureCitePopover() {
  if (citePop && citePop.isConnected) return citePop;
  citePop = document.createElement('div');
  citePop.id = 'citePopover';
  citePop.className = 'cite-pop';
  citePop.setAttribute('role', 'dialog');
  citePop.setAttribute('aria-modal', 'false');
  citePop.hidden = true;
  citePop.addEventListener('mouseenter', cancelCiteClose);
  citePop.addEventListener('mouseleave', scheduleCiteClose);
  citePop.addEventListener('focusin', cancelCiteClose);
  citePop.addEventListener('focusout', e => {
    if (!citePop.contains(e.relatedTarget) && e.relatedTarget !== citeAnchor) scheduleCiteClose();
  });
  citePop.addEventListener('click', e => {
    const item = e.target.closest('button.cite-pop-item');
    if (!item || !item._citeSource) return;
    const sc = S.readerScript;
    const body = $('#mrBody');
    if (sc && body) sc._lastReaderScrollTop = body.scrollTop;
    const src = item._citeSource;
    closeCitePopover(false);
    /* On desktop the chat sits beside the draft canvas, so keep the draft open while flashing the source!
       On narrow mobile screens the draft covers the chat as a sheet, so hide the sheet to reveal the source. */
    if (isMobileSheet()) closeReader(false);
    jumpToChatMessage(src.source_msg_id, src.source_file);
  });
  document.body.appendChild(citePop);
  return citePop;
}
function closeCitePopover(restoreFocus = false) {
  cancelCiteClose();
  const prev = citeAnchor;
  if (prev) prev.setAttribute('aria-expanded', 'false');
  citeAnchor = null;
  if (citePop) {
    citePop.hidden = true;
    citePop.replaceChildren();
  }
  if (restoreFocus && prev && prev.isConnected) prev.focus();
}
function positionCitePopover(anchor, pop) {
  const rect = anchor.getBoundingClientRect();
  const margin = 12;
  const vw = window.innerWidth || 800;
  const vh = window.innerHeight || 600;
  pop.style.left = '0px';
  pop.style.top = '0px';
  pop.hidden = false;
  const pw = pop.offsetWidth || 320;
  const ph = pop.offsetHeight || 120;
  let left = rect.left;
  if (left + pw > vw - margin) left = vw - margin - pw;
  if (left < margin) left = margin;
  const spaceBelow = vh - rect.bottom - margin;
  const spaceAbove = rect.top - margin;
  let top;
  if (spaceBelow >= ph || spaceBelow >= spaceAbove) {
    top = Math.min(vh - margin - ph, rect.bottom + 6);
  } else {
    top = Math.max(margin, rect.top - ph - 6);
  }
  pop.style.left = Math.round(left) + 'px';
  pop.style.top = Math.round(top) + 'px';
}
function openCitePopover(anchor) {
  const sources = anchor && anchor._citeSources;
  if (!Array.isArray(sources) || !sources.length) return;
  cancelCiteClose();
  if (citeAnchor && citeAnchor !== anchor) citeAnchor.setAttribute('aria-expanded', 'false');
  citeAnchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  const pop = ensureCitePopover();
  const sc = S.readerScript;
  pop.replaceChildren();
  sources.forEach(src => {
    const label = formatCitationSourceLabel(src, fmtPage);
    const excerpt = typeof src.excerpt === 'string' ? src.excerpt.trim() : '';
    const canJump = Boolean(sc && !sc.fromList && canJumpToChatMessage(src.source_msg_id, src.source_file));
    const item = document.createElement(canJump ? 'button' : 'div');
    item.className = 'cite-pop-item' + (canJump ? '' : ' is-readonly');
    if (canJump) {
      item.type = 'button';
      item.title = T('script.citeJumpHint');
      item._citeSource = src;
    }
    const titleEl = document.createElement('span');
    titleEl.className = 'cite-pop-title';
    titleEl.textContent = label;
    item.appendChild(titleEl);
    if (excerpt) {
      const exEl = document.createElement('span');
      exEl.className = 'cite-pop-excerpt';
      exEl.textContent = excerpt;
      item.appendChild(exEl);
    }
    if (!canJump) {
      const noteEl = document.createElement('span');
      noteEl.className = 'cite-pop-note';
      noteEl.textContent = T('script.citeNoJump');
      item.appendChild(noteEl);
    }
    pop.appendChild(item);
  });
  positionCitePopover(anchor, pop);
}
function bindCiteEvents() {
  if (citeEventsBound) return;
  citeEventsBound = true;
  const body = $('#mrBody');
  if (body) {
    body.addEventListener('mouseover', e => {
      const pill = e.target.closest('.cite-pill');
      if (pill && body.contains(pill)) openCitePopover(pill);
    });
    body.addEventListener('mouseout', e => {
      const pill = e.target.closest('.cite-pill');
      if (!pill) return;
      const to = e.relatedTarget;
      if (to && (pill.contains(to) || (citePop && citePop.contains(to)))) return;
      scheduleCiteClose();
    });
    body.addEventListener('focusin', e => {
      const pill = e.target.closest('.cite-pill');
      if (pill && body.contains(pill)) openCitePopover(pill);
    });
    body.addEventListener('focusout', e => {
      const pill = e.target.closest('.cite-pill');
      if (!pill) return;
      const to = e.relatedTarget;
      if (to && citePop && citePop.contains(to)) return;
      scheduleCiteClose();
    });
    body.addEventListener('click', e => {
      const pill = e.target.closest('.cite-pill');
      if (!pill || !body.contains(pill)) return;
      e.preventDefault();
      e.stopPropagation();
      if (citeAnchor === pill && citePop && !citePop.hidden) closeCitePopover(false);
      else openCitePopover(pill);
    });
    body.addEventListener('scroll', () => { if (citePop && !citePop.hidden) closeCitePopover(false); });
  }
  document.addEventListener('click', e => {
    if (citePop && !citePop.hidden && !citePop.contains(e.target) && !(citeAnchor && citeAnchor.contains(e.target))) {
      closeCitePopover(false);
    }
    const menu = $('#mrMenu');
    if (menu && menu.classList.contains('open') && !menu.contains(e.target) && !e.target.closest('#mrMoreButton')) {
      closeMenu();
    }
  });
  /* Capture phase so Escape closes an open citation popover first, then the reader menu, then the mobile sheet. */
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (citePop && !citePop.hidden) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeCitePopover(true);
      return;
    }
    const menu = $('#mrMenu');
    if (menu && menu.classList.contains('open')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeMenu();
      const btn = $('#mrMoreButton');
      if (btn && btn.offsetParent) btn.focus();
      return;
    }
    if (isMobileSheet() && isOpen() && !S.modal.length) {
      e.preventDefault();
      closeReader(true);
    }
  }, true);
}

function buildCitePillButton(sources) {
  const pill = formatCitationPill(sources, fmtPage);
  if (!pill.primaryLabel) return null;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cite-pill';
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.setAttribute('aria-expanded', 'false');
  const fullAria = pill.primaryLabel + (pill.extraCount > 0 ? ' +' + pill.extraCount : '');
  btn.setAttribute('aria-label', T('script.citeAria', { label: fullAria }));
  btn._citeSources = pill.sources;
  const lbl = document.createElement('span');
  lbl.className = 'cite-pill-lbl';
  lbl.textContent = pill.primaryLabel;
  btn.appendChild(lbl);
  if (pill.extraCount > 0) {
    const more = document.createElement('span');
    more.className = 'cite-pill-more';
    more.textContent = '+' + pill.extraCount;
    btn.appendChild(more);
  }
  return btn;
}

function markActiveChatCard(sc) {
  const feed = $('#chatFeed');
  if (!feed) return;
  $$('button.fcard-open', feed).forEach(el => {
    el.classList.remove('is-viewing');
    const b = $('.fc-badge', el);
    if (b) b.textContent = T('reader.openCard');
  });
  if (!sc || !isOpen()) return;
  const item = (S.chatHistory || []).find(m => m && m.script === sc);
  const btn = item && item.bubble ? $('button.fcard-open', item.bubble) : null;
  if (btn) {
    btn.classList.add('is-viewing');
    const b = $('.fc-badge', btn);
    if (b) b.textContent = T('reader.viewing');
  }
}

export function syncDraftMeta(sc) {
  if (!sc) return;
  const kindEl = $('#mrKind'), metaEl = $('#mrMeta');
  const isSaved = Boolean(sc.fromList || sc.savedId);
  if (kindEl) {
    kindEl.textContent = T(isSaved ? 'reader.kindSaved' : 'reader.kindDraft');
    kindEl.className = 'pill draft-kind ' + (isSaved ? 'ok' : 'info');
  }
  if (metaEl) {
    const parts = [];
    const topicName = sc.topic && TOPICS[sc.topic] ? TOPICS[sc.topic] : '';
    if (topicName) parts.push(topicName);
    if (sc.duration_min) parts.push(sc.duration_min + ' ' + T('script.min'));
    const wc = wordsOf(sc.text || '');
    if (wc > 0) parts.push(wc + ' ' + T('script.words'));
    metaEl.textContent = parts.join(' · ');
  }
  const hideSave = Boolean(sc.fromList);
  $$('[data-ra=save]', $('#scriptReader')).forEach(btn => { btn.hidden = hideSave; });
}

export function setReaderUpdating(on, text) {
  const bar = $('#mrUpdating');
  if (!bar) return;
  if (on && isOpen()) {
    const lbl = $('#mrUpdatingText');
    if (lbl) lbl.textContent = text || T('reader.updating');
    bar.hidden = false;
  } else {
    bar.hidden = true;
  }
}

/* Paragraphs with sentence-level Gemini citation pills (Contract D), falling back to paragraph-level badges for legacy scripts. */
function paintBody(sc) {
  closeCitePopover(false);
  const body = $('#mrBody'), paras = splitScriptParagraphs(sc.text), cites = sc.citations || [], warns = sc.warnings || [];
  body.replaceChildren();
  let usedSentenceCites = false;
  let hasUncited = false;
  paras.forEach((p, i) => {
    const c = cites.find(x => x.paragraph === i + 1 || x.paragraph_index === i);
    const alignedSents = alignParagraphSentences(p, c);
    const div = document.createElement('div');
    div.className = 'para';
    if (alignedSents) {
      usedSentenceCites = true;
      let end = 0;                                    // in p: where the sentence found last ends
      alignedSents.forEach((sent, idx) => {
        const text = typeof sent.text === 'string' ? sent.text : '', start = p.indexOf(text, end);
        // The paragraph's own spacing between sentences: rejected-text highlights count offsets in sc.text.
        const gap = start < 0 ? '' : p.slice(end, start);
        if (idx > 0) div.appendChild(document.createTextNode(/^\s+$/.test(gap) ? gap : ' '));
        if (start >= 0) end = start + text.length;
        const span = document.createElement('span');
        span.className = 'sent';
        span.textContent = text;
        div.appendChild(span);
        if (sent.status === 'cited' && Array.isArray(sent.sources) && sent.sources.length) {
          const btn = buildCitePillButton(sent.sources);
          if (btn) div.appendChild(btn);
        } else {
          hasUncited = true;
        }
      });
    } else {
      const ptxt = document.createElement('span');
      ptxt.className = 'ptxt';
      ptxt.textContent = p;
      div.appendChild(ptxt);
      if (c) {
        if (c.status === 'cited') {
          const srcList = Array.isArray(c.sources) && c.sources.length ? c.sources : [c];
          const btn = buildCitePillButton(srcList);
          if (btn) div.appendChild(btn);
        } else {
          hasUncited = true;
          const badge = document.createElement('span');
          badge.className = 'cite un';
          badge.textContent = T('script.uncited');
          div.appendChild(badge);
        }
      }
    }
    body.appendChild(div);
  });
  if (warns.length) {
    const wp = document.createElement('p');
    wp.className = 'note';
    wp.style.marginTop = '8px';
    wp.style.color = 'var(--warn,#b45309)';
    wp.textContent = warns.join(' ');
    body.appendChild(wp);
  }
  if (!usedSentenceCites) hasUncited = cites.some(x => x.status !== 'cited');
  const citeNote = !cites.length ? T('script.citeNone') : (hasUncited ? T('script.uncitedHelp') : T('script.citeAllOk'));
  const np = document.createElement('p');
  np.className = 'note';
  np.style.marginTop = '10px';
  np.textContent = citeNote;
  body.appendChild(np);
  $('#mrTitle').textContent = sc.cardName || sc.title;
  syncDraftMeta(sc);
}

export function isOpen() {
  const pane = $('#scriptReader');
  return Boolean(pane && !pane.hidden && pane.classList.contains('open'));
}

/* opts.edit: start in edit mode (the pencil in Saved Scripts).
   opts.silent: open side-by-side without stealing keyboard focus from the chat composer. */
export function openReader(sc, opts) {
  opts = opts || {};
  const pane = $('#scriptReader'), ws = $('#studioWorkspace'), toggle = $('#studioDraftToggle'), resizer = $('#studioResizer');
  if (!pane) return;
  clearReaderMarks();
  bindCiteEvents();
  S.readerScript = sc;
  draft = null;                                     // an edit left open last time is dropped
  setEditing(false, false);
  paintBody(sc);
  setReaderUpdating(false);
  closeMenu();
  pane.hidden = false;
  pane.classList.add('open');
  if (ws) ws.classList.add('has-draft');
  if (resizer) resizer.hidden = false;
  if (toggle) toggle.hidden = true;
  $('#mrBody').scrollTop = Number.isFinite(sc._lastReaderScrollTop) ? sc._lastReaderScrollTop : 0;
  markActiveChatCard(sc);
  if (opts.edit) startEdit();
  else if (!opts.silent && isMobileSheet()) {
    const closeBtn = $('#mrClose');
    if (closeBtn) closeBtn.focus();
  }
}

export function closeReader(restoreFocus = false, opts = {}) {
  const pane = $('#scriptReader'), ws = $('#studioWorkspace'), toggle = $('#studioDraftToggle'), resizer = $('#studioResizer');
  const body = $('#mrBody');
  if (S.readerScript && body && isOpen()) S.readerScript._lastReaderScrollTop = body.scrollTop;
  if (pane) {
    pane.classList.remove('open');
    pane.hidden = true;
  }
  if (ws) ws.classList.remove('has-draft');
  if (resizer) resizer.hidden = true;
  setReaderUpdating(false);
  onReaderClosed();
  closeMenu();
  if (opts.clear) {
    S.readerScript = null;
    if (toggle) toggle.hidden = true;
  } else if (toggle) {
    toggle.hidden = !S.readerScript;
  }
  markActiveChatCard(null);
  if (restoreFocus && toggle && !toggle.hidden) toggle.focus();
}

export function setupStudioResizer() {
  const resizer = $('#studioResizer'), ws = $('#studioWorkspace');
  if (!resizer || !ws || resizer._bound) return;
  resizer._bound = true;
  const MIN_PCT = 30, MAX_PCT = 52, DEFAULT_PCT = 38;
  let currentPct = DEFAULT_PCT;
  const applyPct = pct => {
    currentPct = Math.round(Math.max(MIN_PCT, Math.min(MAX_PCT, pct)) * 10) / 10;
    ws.style.setProperty('--studio-chat-w', currentPct + '%');
  };
  resizer.addEventListener('dblclick', () => applyPct(DEFAULT_PCT));
  resizer.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); applyPct(currentPct - 2); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); applyPct(currentPct + 2); }
    else if (e.key === 'Home') { e.preventDefault(); applyPct(DEFAULT_PCT); }
  });
  resizer.addEventListener('pointerdown', e => {
    if (isMobileSheet()) return;
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    ws.classList.add('is-resizing');
    const onMove = ev => {
      const rect = ws.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rawPct = ((ev.clientX - rect.left) / rect.width) * 100;
      applyPct(rawPct);
    };
    const onUp = () => {
      ws.classList.remove('is-resizing');
      resizer.removeEventListener('pointermove', onMove);
      resizer.removeEventListener('pointerup', onUp);
      resizer.removeEventListener('pointercancel', onUp);
    };
    resizer.addEventListener('pointermove', onMove);
    resizer.addEventListener('pointerup', onUp);
    resizer.addEventListener('pointercancel', onUp);
  });
}

export function reopenLastDraft() {
  if (S.readerScript) {
    openReader(S.readerScript);
    return;
  }
  const list = S.chatHistory || [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i] && list[i].role === 'ai' && list[i].script) {
      openReader(list[i].script);
      return;
    }
  }
}

/* A saved script changed elsewhere (or here): show the new version if the reader has it open. */
export function refreshReader(row) {
  const sc = S.readerScript;
  if (!sc || sc.savedId !== row.id) return;
  sc.title = sc.cardName = row.title;
  if (row.body !== sc.text) { sc.text = row.body; sc.citations = []; }
  if (isOpen() && !draft) paintBody(sc);
}
export function closeReaderIfShowing(savedId) {
  if (S.readerScript && S.readerScript.savedId === savedId) closeReader(false, { clear: true });
}

/* ---- edit in place: the title and the text stay exactly where and how they look; only a caret appears ---- */
function paintEditButton(on) {
  const edit = $('#mrEdit'), surface = $('.draft-surface', $('#scriptReader'));
  if (surface) surface.classList.toggle('is-editing', on);
  if (!edit) return;
  edit.classList.toggle('is-cancel', on);
  edit.dataset.mode = on ? 'cancel' : 'edit';
  const label = T(on ? 'common.cancel' : 'saved.edit');
  edit.setAttribute('aria-label', label);
  edit.title = label;
  const lbl = $('.lbl-edit', edit);
  if (lbl) lbl.textContent = label;
}
/* `after` runs once Edit is back (leaving edit mode): the saved tick appears then, not before. */
function setEditing(on, animate, after) {
  const title = $('#mrTitle'), body = $('#mrBody'), save = $('#mrSave'), edit = $('#mrEdit');
  setEditable(title, on); setEditable(body, on);
  body.classList.toggle('reader-editing', on);
  clearErr($('#mrError'));
  if (!animate) {
    save.hidden = !on;
    edit.hidden = false;
    paintEditButton(on);
    if (after) after();
    return;
  }
  popIn(body, { y: 6, duration: 260 });
  if (on) {
    paintEditButton(true);
    save.hidden = false;
    popIn(save, { y: 4, duration: 200 });
    return;
  }
  popOut(save, () => {
    paintEditButton(false);
    edit.hidden = false;
    popIn(edit, { y: 4, duration: 200 });
    if (after) after();
  });
}
export function startEdit() {
  const sc = S.readerScript; if (!sc) return;
  closeCitePopover(false);
  draft = { title: sc.cardName || sc.title, text: sc.text };
  // A chat script that is not in the database only changes in this browser, so its button says Done, not Save.
  const save = $('#mrSave'); save.dataset.t = sc.fromList ? 'common.save' : 'common.done'; save.textContent = T(save.dataset.t);
  $('#mrTitle').textContent = draft.title;
  fillParagraphs($('#mrBody'), draft.text);          // plain paragraphs, no citation badges while editing
  setEditing(true, true);
  caretToStart($('#mrBody'));
}
export function toggleEdit() {
  if (draft) { clearReaderMarks(); draft = null; paintBody(S.readerScript); setEditing(false, true); } else startEdit();
}
function readTitle() { return $('#mrTitle').innerText.replace(/\n/g, ' ').trim(); }
function hasUnsavedEdit() {
  if (!draft) return false;
  const sc = S.readerScript;
  return readTitle() !== (sc.cardName || sc.title) || editedText($('#mrBody')) !== sc.text.trim();
}
export function saveEdit() {
  const sc = S.readerScript; if (!sc || !draft) return;
  const title = readTitle(), text = editedText($('#mrBody')), err = $('#mrError');
  if (!title) { showErr(err, T('saved.errNameEmpty')); $('#mrTitle').focus(); return; }
  if (!text) { showErr(err, T('saved.errBodyEmpty')); $('#mrBody').focus(); return; }
  const titleChanged = title !== (sc.cardName || sc.title), textChanged = text !== sc.text.trim();
  const done = () => { clearReaderMarks(); draft = null; paintBody(sc); setEditing(false, true, () => showSavedTick($('#mrSavedTick'))); };
  if (!titleChanged && !textChanged) { done(); return; }
  if (sc.fromList) {                                   // a saved script: the database copy changes
    const patch = {};
    if (titleChanged) patch.title = title;
    if (textChanged) patch.body = text;
    patchSavedScript(sc.savedId, patch, err, { onRejected: findings => draft && markReaderRejected(sc, text, findings) }).then(row => { if (row) done(); });
    return;
  }
  // a chat script: only the copy in this browser changes (the chat bubble and localStorage)
  sc.title = sc.cardName = title;
  if (textChanged) { sc.text = text; sc.citations = []; sc.warnings = []; sc.savedId = null; }   // no longer the saved copy
  refreshChatScript(sc);
  done();
}
export function setupReaderTitle() {
  $('#mrBody').addEventListener('input', () => {
    if (!readerTrack) return;
    const model = flatModel($('#mrBody'));
    readerTrack.items = window.ScriptCheck.trackEdit(readerTrack.lastText, model.text, readerTrack.items).items;
    readerTrack.lastText = model.text; paintFlatMarks($('#mrBody'), 'scr-', readerTrack.items);
  });
  guardTitle($('#mrTitle'), () => CONFIG.SCRIPT_TITLE_MAX_CHARS, () => caretToStart($('#mrBody')));
}

/* ---- actions: Save script / Copy text / Download / Practise (shared by footer bar and compact menu). ---- */
export function onMenuClick(e) {
  const b = e.target.closest('[data-ra]'); if (!b || !S.readerScript) return;
  const action = b.getAttribute('data-ra'), sc = S.readerScript;
  closeMenu();
  if (hasUnsavedEdit()) openConfirmDialog(T('reader.unsavedTitle'), T('reader.unsavedMsg'), T('reader.useLast'), () => runScriptAction(sc, action));
  else runScriptAction(sc, action);
}
export function toggleMenu() {
  const menu = $('#mrMenu'), open = !menu.classList.contains('open');
  if (!open) { closeMenu(); return; }
  menu.classList.add('open');
  $('#mrMoreButton').setAttribute('aria-expanded', String(open));
  // phones: focus without scrolling, or the box jumps to show the menu while it is still sliding in
  if (open) { const first = $$('[data-ra]:not([hidden])', menu)[0]; if (first) first.focus(matchMedia('(max-width: 720px)').matches ? { preventScroll: true } : undefined); }
}
export function closeMenu() {
  const menu = $('#mrMenu');
  const btn = $('#mrMoreButton');
  if (menu && menu.contains(document.activeElement) && btn) btn.focus({ preventScroll: true });
  if (menu) menu.classList.remove('open');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}
/* A tap anywhere outside the menu and its button closes it */
document.addEventListener('pointerdown', e => {
  if ($('#mrMenu')?.classList.contains('open') && !e.target.closest('#mrMenu, #mrMoreButton')) closeMenu();
}, true);

/* The script actions, shared by the draft pane footer/menu and the chat bubble buttons. */
export function runScriptAction(sc, action) {
  if (action === 'practice') {
    if (practiceLocked()) return;   // an evaluation runs in the background: leave the Practice text alone
    discardPracticeReport();
    const lbl = sc.cardName || sc.title || TOPICS[sc.topic] || sc.topic;
    const generated = ['generated', 'template', 'llm', 'generated_template', 'generated_llm'].includes(sc.source);
    S.texts.mine = { id: sc.savedId || null, title: lbl, short: lbl, text: sc.text, topic: sc.topic, duration_min: sc.duration_min || null, scriptKind: sc.savedId ? 'saved' : generated ? 'ai' : 'free' };
    // ADR-026: no check before Practice, the script goes straight to Record
    S.pickerTab = 'mine'; S.choosing = true;
    closeCitePopover(false);
    if (isMobileSheet() && isOpen()) closeReader(false);
    go('practice');
    practiceNow();
  } else if (action === 'save') {
    saveChatScript(sc);
  } else if (action === 'copy') {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(sc.text).then(() => toast(T('script.copied')), () => toast(T('script.copyFail'), true));
    else toast(T('script.copyFail'), true);
  } else if (action === 'download') {
    const url = URL.createObjectURL(new Blob([sc.text], { type: 'text/plain' })), a = document.createElement('a');
    a.href = url; a.download = T('script.downloadName'); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 500);
  }
}
/* Closing the draft pane drops an unsaved edit and clears any highlight marks. */
export function onReaderClosed() {
  closeCitePopover(false);
  clearReaderMarks();
  draft = null;
}
