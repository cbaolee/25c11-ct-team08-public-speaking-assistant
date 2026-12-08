import { api, readJson } from '../api.js';
import { T } from '../i18n.js';
import { localCache } from '../local_cache.js';
import { chooseVersion, syncWrite } from '../sync.js';
import { openConfirmDialog } from '../modals/confirm.js';
import { pickSavedScript, renderPractice, startMineEdit } from '../screens/practice.js';
import { closeReaderIfShowing, markReaderRejected, openReader, refreshReader } from '../screens/script_reader.js';
import { forgetSavedScript, renameChatScript } from '../screens/script_studio.js';
import { CONFIG, S } from '../state.js';
import { closeModal, openModal, popIn, slideDown, slideUp, toast, withBusy } from '../ui.js';
import { $, $$, IC, clearErr, esc, showErr } from '../utils.js';

/* ---------- Saved Scripts: the user's own list, shown on Practice (Mine tab) and in Script Studio (Show my scripts) ----------
   A script reaches this list only through Save. Practice never saves: a practised script is kept in sessions.script_snapshot. */

const PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>';
const TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
export function savedScriptLimit() {
  return CONFIG.MAX_SAVED_SCRIPTS;
}
export function isSavedListFull() {
  return S.savedScripts !== null && S.savedScriptTotal >= savedScriptLimit();
}

/* GET /api/scripts returns every saved script (the default page is the whole cap) plus total and limit. */
export function loadSavedScripts() {
  if (!S.user) return Promise.resolve();
  const user = S.user;
  return api('/api/scripts').then(r => (r.ok ? r.json() : null)).then(d => {
    if (!d || S.user !== user) return false;
    applySavedScripts(d);
    localCache.savePart(user.id, 'scripts', d);
    return true;
  }).catch(() => false);
}
/* GET /api/scripts body (or the cached copy of it) -> S.savedScripts, then the lists are drawn again. */
export function applySavedScripts(d) {
  S.savedScripts = d.items || [];
  S.savedScriptTotal = d.total != null ? d.total : S.savedScripts.length;
  if (d.limit != null) CONFIG.MAX_SAVED_SCRIPTS = d.limit;
  const mine = S.texts.mine;
  if (mine && mine.id && !S.savedScripts.some(s => s.id === mine.id)) S.texts.mine = null;   // deleted elsewhere
  renderSavedLists();
}

/* Meta line shared by the lists and the Practice preview: "658 words". */
export function scriptMeta(wordCount) {
  return T('saved.words', { n: wordCount });
}
/* Same card as a script in the Chat Feed: file icon, name, meta; then Edit and Delete icons. */
function itemHtml(script, selectedId) {
  const on = script.id === selectedId;
  return '<li class="fcard saved-item' + (on ? ' is-on' : '') + '" data-id="' + esc(script.id) + '">' +
    '<button type="button" class="saved-pick" data-act="open"' + (on ? ' aria-current="true"' : '') + '>' + IC.file +
    '<span class="fc-main"><span class="fc-name">' + esc(script.title) + '</span><span class="note">' + esc(scriptMeta(script.word_count)) + '</span></span></button>' +
    '<button type="button" class="btn btn-ghost iconbtn saved-act" data-act="edit" aria-label="' + esc(T('saved.editAria', { title: script.title })) + '" title="' + esc(T('saved.edit')) + '">' + PENCIL + '</button>' +
    '<button type="button" class="btn btn-ghost iconbtn saved-act saved-del" data-act="delete" aria-label="' + esc(T('saved.deleteAria', { title: script.title })) + '" title="' + esc(T('common.delete')) + '">' + TRASH + '</button>' +
    '</li>';
}
/* Cards rise in one after another when the list content changes (not on every repaint of the same list). */
function listKey(items) {
  return items.map(s => s.id + s.title + s.word_count).join('|');
}
function fillList(list, count, countKey, empty, selectedId, motion) {
  if (!list) return;
  if (S.savedScripts === null) {   // still loading in the background (after log in)
    list.innerHTML = '<li class="saved-skel" aria-hidden="true"><div class="skel"></div><div class="skel" style="width:62%"></div></li>';
    list._shown = null; list.hidden = false; list.setAttribute('aria-busy', 'true');
    if (empty) empty.hidden = true;
    if (count) count.textContent = '';
    return;
  }
  list.removeAttribute('aria-busy');
  const items = S.savedScripts;
  const html = items.map(s => itemHtml(s, selectedId)).join('');
  const fresh = list._shown !== listKey(items);
  list.innerHTML = html;
  list._shown = items.map(s => s.id + s.title + s.word_count).join('|');
  list.hidden = !items.length;
  if (empty) empty.hidden = !!items.length;
  if (count) count.textContent = T(countKey, { n: S.savedScriptTotal, max: savedScriptLimit() });
  if (fresh && list.offsetParent) $$('.saved-item', list).forEach((li, i) => popIn(li, Object.assign({}, motion, { delay: (motion && motion.delay || 0) + i * 45 })));
}
export function renderSavedLists() {
  const mine = S.texts.mine;
  fillList($('#mineList'), $('#mineCount'), 'saved.countLong', $('#mineEmpty'), mine && mine.id);
  // Show my scripts: after the menu has grown, the cards slide in to the right one after another
  fillList($('#studioSavedList'), $('#studioSavedCount'), 'saved.count', $('#studioSavedEmpty'), null, { x: -24, y: 0, duration: 340, delay: 200 });
  $('#mineSideCount').textContent = $('#studioSavedCount').textContent;   // the Mine List drawer (phones) heads its list like the Saved Menu
}

/* One click handler for both lists. `where`: 'practice' edits and shows on the right; 'studio' opens the reader. */
export function onSavedListClick(e, where) {
  const b = e.target.closest('[data-act]'), li = e.target.closest('.saved-item');
  if (!b || !li) return;
  const id = li.getAttribute('data-id'), act = b.getAttribute('data-act');
  if (act === 'delete') deleteSavedScript(id, li);
  else if (where === 'practice') {
    if (act === 'edit') startMineEdit(id); else pickSavedScript(id, true);
  } else openSavedScript(id, act === 'edit');
}

/* ---- Script Name Dialog: one text box; resolves with the trimmed name, or never when cancelled ---- */
export function askScriptName(heading, okLabel, initial) {
  return new Promise(resolve => {
    const input = $('#scriptNameInput');
    $('#scriptNameTitle').textContent = heading;
    $('#scriptNameOk').textContent = okLabel;
    input.maxLength = CONFIG.SCRIPT_TITLE_MAX_CHARS;
    input.value = (initial || '').slice(0, CONFIG.SCRIPT_TITLE_MAX_CHARS);
    clearErr($('#scriptNameError')); input.removeAttribute('aria-invalid');
    paintNameCount();
    S.nameDialog = resolve;
    openModal('scriptNameDialog', { focus: '#scriptNameInput' });
    input.select();
  });
}
/* The name box stops at the limit (pasting a longer name keeps only the first characters). */
export function paintNameCount() {
  const input = $('#scriptNameInput'), max = CONFIG.SCRIPT_TITLE_MAX_CHARS;
  if (input.value.length > max) input.value = input.value.slice(0, max);
  $('#scriptNameCount').textContent = T('saved.nameCount', { n: input.value.length, max });
}
export function confirmScriptName() {
  const input = $('#scriptNameInput'), name = input.value.trim();
  if (!name) { showErr($('#scriptNameError'), T('saved.errNameEmpty')); input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
  const resolve = S.nameDialog; S.nameDialog = null;
  closeModal('scriptNameDialog');
  if (resolve) resolve(name);
}

/* A notice with only a Close button (list full, duplicate text). */
function openNotice(title, message) {
  $('#scriptListFullTitle').textContent = title;
  $('#scriptListFullMessage').textContent = message;
  openModal('scriptListFull', { focus: '[data-close]' });
}
/* 409 duplicate name or text: its notice. False for any other error. */
function openDuplicateNotice(j) {
  const notice = j && window.ScriptDuplicate.duplicateNotice(j.error_code);
  if (notice) openNotice(T(notice.title), T(notice.message, { title: j.duplicate_title }));
  return !!notice;
}
export function openListFull() {
  openNotice(T('saved.fullTitle'), T('saved.fullMsg', { max: savedScriptLimit() }));
}

/* Save a script to the database. `sc`: { title, cardName?, text }. `askName`: ask for a name first (Own tab,
   which has no name field); otherwise the script keeps the name it already shows. A duplicate name or text
   shows its notice and nothing is saved. Resolves with the saved row, or null when nothing was saved. */
export function openSafetyAlert(findings, { titleFlagged = false } = {}) {
  const list = $('#msList'), hint = $('#msMarksHint');
  list.replaceChildren(); list.hidden = true; hint.hidden = true;
  findings = Array.isArray(findings) ? findings : [];
  const rows = titleFlagged ? [null, ...findings] : findings;
  rows.slice(0, 5).forEach(finding => {
    const li = document.createElement('li'), label = document.createElement('strong');
    label.className = 'sc-k-unsafe'; label.textContent = T('check.kindUnsafe'); li.appendChild(label);
    const excerpt = finding && Array.from(finding.text || '');
    li.appendChild(document.createTextNode(finding ? ': \u201C' + excerpt.slice(0, 40).join('') + (excerpt.length > 40 ? '\u2026' : '') + '\u201D' : ': ' + T('safety.titleFlagged')));
    list.appendChild(li);
  });
  if (rows.length > 5) { const li = document.createElement('li'); li.textContent = T('safety.more', { n: rows.length - 5 }); list.appendChild(li); }
  list.hidden = !rows.length;
  openModal('safetyAlert');
}
function showRejection(j, sentBody, onRejected) {
  const findings = Array.isArray(j.findings) ? j.findings : [], titleFlagged = !!j.title_flagged;
  openSafetyAlert(findings, { titleFlagged });
  const hint = $('#msMarksHint');
  const located = window.ScriptCheck.locateFindings(sentBody || '', findings);
  if (located.length && onRejected && onRejected(located, titleFlagged)) hint.hidden = false;
  else if (onRejected && !located.length) onRejected(located, titleFlagged);
}
// The Studio also opens this modal directly; discard the previous list when it closes.
if (typeof document !== 'undefined') {
  const modal = $('#safetyAlert');
  new MutationObserver(() => { if (!modal.classList.contains('show')) { $('#msList').replaceChildren(); $('#msList').hidden = true; $('#msMarksHint').hidden = true; } }).observe(modal, { attributes: true, attributeFilter: ['class'] });
}
export function saveScriptAs(sc, askName, opts) {
  if (askName && isSavedListFull()) { openListFull(); return Promise.resolve(null); }
  const named = askName
    ? askScriptName(T('saved.saveTitle'), (opts && opts.okLabel) || T('common.save'), sc.cardName || sc.title)
    : Promise.resolve((sc.cardName || sc.title || '').slice(0, CONFIG.SCRIPT_TITLE_MAX_CHARS));
  return named.then(name => {
    const sentBody = sc.text;
    // The server checks the text (moderation, duplicates) before it keeps it, so the user waits
    // for that answer; the outbox only makes the retries safe (one Idempotency-Key).
    return withBusy(syncWrite({ method: 'POST', url: '/api/scripts', body: { title: name, body: sentBody }, resource: 'scripts:new' }), T('busy.saving')).then(({ ok, json: j, cancelled }) => {
      if (cancelled) return null;
      if (!ok) {
        const code = j && j.error_code;
        if (code === 'script_limit_reached') { openListFull(); loadSavedScripts(); return null; }
        if (code === 'content_rejected') { showRejection(j, sentBody, opts && opts.onRejected ? opts.onRejected : findings => markReaderRejected(sc, sentBody, findings)); return null; }
        if (openDuplicateNotice(j)) return null;
        toast((j && j.message) || T('eval.errServer'), true);
        return null;
      }
      toast(T('saved.saved', { title: j.title }));
      loadSavedScripts();
      return j;
    });
  });
}

/* PATCH a saved script with what changed ({ title?, body? }). Resolves with the new row, or null with the error shown
   in `errorBox`. Every place that shows the script is updated (both lists, Practice, the reader, chat bubbles).
   A rename alone is shown at once and sent in the background (undone if the server refuses it).
   A new text waits for the server, which checks it first (moderation, duplicates). */
export function patchSavedScript(id, patch, errorBox, opts) {
  const item = (S.savedScripts || []).find(x => x.id === id);
  if (!('body' in patch) && 'title' in patch && item) return renameInBackground(item, patch.title);
  const op = { method: 'PATCH', url: '/api/scripts/' + encodeURIComponent(id), body: patch, ifMatch: item ? item.version : undefined };
  return withBusy(sendScriptPatch(op), T('busy.saving')).then(({ ok, json: j, conflict, cancelled }) => {
    if (cancelled) return null;
    if (conflict) return null;   // sendScriptPatch already asked which version to keep
    if (!ok) {
      if (j && j.error_code === 'content_rejected') showRejection(j, patch.body || '', opts && opts.onRejected);
      else if (openDuplicateNotice(j)) { /* notice shown */ }
      else showErr(errorBox, (j && j.message) || T('eval.errServer'));
      return null;
    }
    applyEdit(j, 'body' in patch);
    toast(T('saved.edited'));
    return j;
  });
}
/* Sends a script PATCH; on 409 version_conflict asks which copy to keep, then sends mine again
   over the latest version, or shows theirs. */
function sendScriptPatch(op) {
  return syncWrite(op).then(result => {
    if (!result.conflict || !result.latest) return result;
    return chooseVersion(T('sync.whatScript')).then(choice => {
      if (choice === 'mine') return sendScriptPatch(Object.assign({}, op, { ifMatch: result.latest.version }));
      applyEdit(result.latest, true);
      toast(T('sync.theirsKept'));
      return result;
    });
  });
}
function renameInBackground(item, title) {
  const before = { title: item.title, version: item.version };
  const mine = S.texts.mine && S.texts.mine.id === item.id ? S.texts.mine : null;
  const reader = S.readerScript && S.readerScript.savedId === item.id ? S.readerScript : null;
  // The text does not change; it is only needed by the places that show it (Practice, the reader).
  const local = { id: item.id, title, word_count: item.word_count, body: mine ? mine.text : reader ? reader.text : undefined };
  applyEdit(local, false);
  toast(T('saved.edited'));
  const op = { method: 'PATCH', url: '/api/scripts/' + encodeURIComponent(item.id), body: { title }, ifMatch: before.version };
  sendScriptPatch(op).then(({ ok, json: j, conflict, cancelled }) => {
    if (cancelled || conflict) return;
    if (ok) { const row = (S.savedScripts || []).find(x => x.id === item.id); if (row && j) row.version = j.version; return; }
    applyEdit(Object.assign({}, local, { title: before.title }), false);   // undo
    // Only the title was sent, so it is what got refused (the server's title_flagged misses a Llama Guard only refusal).
    if (j && j.error_code === 'content_rejected') showRejection({ ...j, title_flagged: true }, '');
    else if (!openDuplicateNotice(j)) toast((j && j.message) || T('sync.undone'), true);
  });
  return Promise.resolve(local);
}
function applyEdit(row, bodyChanged) {
  const item = (S.savedScripts || []).find(x => x.id === row.id);
  if (item) { item.title = row.title; item.word_count = row.word_count; if (row.version != null) item.version = row.version; }
  const mine = S.texts.mine;
  if (mine && mine.id === row.id) { mine.title = mine.short = row.title; mine.text = row.body; }
  refreshReader(row);
  if (bodyChanged) forgetSavedScript(row.id);   // the chat keeps the assistant's text, which is no longer this saved script
  else renameChatScript(row.id, row.title);
  renderSavedLists();
  if (S.screen === 'practice') renderPractice();
}

/* Delete after a confirm; the card folds away before the list reloads. */
export function deleteSavedScript(id, card) {
  const row = (S.savedScripts || []).find(s => s.id === id);
  openConfirmDialog(T('saved.deleteTitle'), T('saved.deleteMsg', { title: row ? row.title : '' }), T('common.delete'), () => {
    // Shown at once; the outbox sends it in the background and the delete is undone if refused.
    const before = { list: (S.savedScripts || []).slice(), total: S.savedScriptTotal, mine: S.texts.mine, own: S.ownSaved };
    if (S.texts.mine && S.texts.mine.id === id) S.texts.mine = null;
    if (S.ownSaved && S.ownSaved.id === id) S.ownSaved = null;
    closeReaderIfShowing(id);
    toast(T('saved.deleted'));
    const removed = new Promise(done => foldAway(card, () => {
      // drop the row here first, so the lists redraw as they already look (no cards rising in again)
      S.savedScripts = (S.savedScripts || []).filter(s => s.id !== id);
      S.savedScriptTotal = Math.max(0, S.savedScriptTotal - 1);
      const key = listKey(S.savedScripts);
      $$('.saved-list').forEach(list => { list._shown = key; });
      renderSavedLists();
      if (S.screen === 'practice') renderPractice();
      done();
    }));
    syncWrite({ method: 'DELETE', url: '/api/scripts/' + encodeURIComponent(id) }).then(result => removed.then(() => {
      if (result.cancelled) return;
      if (result.ok || result.status === 404) {   // 404: already gone, which is what the user wanted
        forgetSavedScript(id);
        loadSavedScripts().then(() => { if (S.screen === 'practice') renderPractice(); });
        return;
      }
      S.savedScripts = before.list; S.savedScriptTotal = before.total;   // undo
      if (!S.texts.mine) S.texts.mine = before.mine;
      if (!S.ownSaved) S.ownSaved = before.own;
      renderSavedLists();
      if (S.screen === 'practice') renderPractice();
      toast(T('sync.undone'), true);
    }));
  });
}
/* A deleted card fades out where it is; then its space closes, so only the cards below slide up. */
function foldAway(el, done) {
  if (!el || !el.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) { done(); return; }
  const fade = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'ease-out', fill: 'forwards' });
  fade.onfinish = () => {
    const list = el.parentElement, gap = list ? parseFloat(getComputedStyle(list).rowGap) || 0 : 0;
    el.style.overflow = 'hidden';
    const close = el.animate([
      { height: el.offsetHeight + 'px', marginBottom: '0px', opacity: 0 },
      { height: '0px', marginBottom: -gap + 'px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px', opacity: 0 }
    ], { duration: 300, easing: 'cubic-bezier(.2, .7, .3, 1)', fill: 'forwards' });
    close.onfinish = () => { el.remove(); done(); };
  };
}

/* Script Studio: open a saved script in the reader (`edit`: straight into editing, from the list's pencil). */
export function openSavedScript(id, edit) {
  closeStudioSavedMenu(false);
  withBusy(api('/api/scripts/' + encodeURIComponent(id)), T('busy.loading')).then(r => (r.ok ? r.json() : null)).then(s => {
    if (!s) { toast(T('eval.errServer'), true); return; }
    openReader({ title: s.title, cardName: s.title, text: s.body, citations: [], warnings: [], savedId: s.id, fromList: true }, { edit });
  }).catch(() => toast(T('eval.errNet'), true));
}

/* ---- Script Studio "Show my scripts" menu: opens upward from the button at the top right of the Composer ---- */
export function toggleStudioSavedMenu() {
  const menu = $('#studioSavedMenu'), btn = $('#studioSavedButton');
  if (!menu.hidden && !menu._closing) { closeStudioSavedMenu(true); return; }
  const list = $('#studioSavedList');
  if (S.savedScripts !== null) {
    // Already loaded (at log in): the list is in the menu as it rolls out, no waiting. A quiet refresh follows;
    // the cards only animate if the list has changed meanwhile.
    renderSavedLists();
    slideDown(menu);
    btn.setAttribute('aria-expanded', 'true');
    const first = $$('#studioSavedList .saved-pick')[0];
    if (first) first.focus({ preventScroll: true });
    loadSavedScripts();
    return;
  }
  list.innerHTML = ''; list._shown = null;          // not loaded yet: start empty, the cards arrive once the list is in
  $('#studioSavedEmpty').hidden = true;
  slideDown(menu);                                  // same roll-out as the Category and Duration lists
  btn.setAttribute('aria-expanded', 'true');
  const h0 = menu.offsetHeight;
  loadSavedScripts().then(() => {
    const h1 = menu.offsetHeight;
    if (h1 > h0 + 1 && menu.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      menu.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: 360, easing: 'cubic-bezier(.2, .7, .3, 1)' });   // grows upward
    }
    const first = $$('#studioSavedList .saved-pick')[0];
    if (first) first.focus({ preventScroll: true });
  });
}
export function closeStudioSavedMenu(focusButton) {
  const menu = $('#studioSavedMenu');
  if (!menu || menu.hidden || menu._closing) return;
  $('#studioSavedButton').setAttribute('aria-expanded', 'false');
  slideUp(menu);
  if (focusButton) $('#studioSavedButton').focus();
}
