import { T } from './i18n.js';
import { hideTip } from './charts.js';
import { sh } from './data.js';
import { BAND_PILL, PART_BODY, PART_CHARTS, PART_KEYS, bandOf, keyNumbersHtml, seekWord } from './screens/report.js';
import { S } from './state.js';
import { edgeSlide, toast } from './ui.js';
import { $, $$, esc } from './utils.js';

/* ---------- phone-only behaviour (720px and below) ----------
   Everything here checks isPhone() first, so wider screens keep their own layout and behaviour.
   1. Report: View details opens the Detail Page (slides in from the right) instead of Component Detail.
   2. Script Studio: tapping empty space in the Chat Feed makes the Composer small again; Category and
      Duration lists are as wide as their longest choice.
   3. Text boxes stay visible above the on-screen keyboard (--kb is the keyboard height). */
export const PHONE_QUERY = '(max-width: 720px)';
export const isPhone = () => matchMedia(PHONE_QUERY).matches;
const calmMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---- 1. Detail Page on the Report ---- */
const DETAIL_SLIDE_MS = 320;
function detailSections(s) {
  const sc = s.sc;
  const list = [{ id: 'dpKey', title: T('overview.keyNumbers'), html: keyNumbersHtml(sc).replace(/^<h3>[^<]*<\/h3>/, '') }];
  Object.keys(PART_KEYS).forEach(k => {
    const v = sc[k], b = bandOf(v);
    const pill = '<span class="pill ' + (v == null ? 'warn' : BAND_PILL[b]) + '">' + esc(v == null ? T('common.na') : sh(v) + ' / 100 · ' + T('part.band_' + b)) + '</span>';
    list.push({ id: 'dp' + k, key: k, title: T('report.' + PART_KEYS[k]),
      html: '<div class="row between dpage-sub"><p class="note">' + esc(T('part.weight', { w: T('report.w' + k) })) + '</p>' + pill + '</div>' +
        (v == null ? '<p class="note">' + esc(T('eval.naPart')) + '</p>' : PART_BODY[k](s)) });
  });
  return list;
}
export function openDetailPage() {
  const s = S.currentSession;
  if (!s || s.sc.status !== 'ok') return;
  hideTip();
  $('#mpartBody').innerHTML = '';   // the chart ids live in one place at a time
  const page = $('#detailPage'), secs = detailSections(s);
  $('#detailBody').innerHTML = secs.map(x => '<section class="dpage-sec" id="' + x.id + '" aria-labelledby="' + x.id + 'H"><h2 id="' + x.id + 'H">' + esc(x.title) + '</h2>' + x.html + '</section>').join('');
  page._opener = document.activeElement;
  page.hidden = false; page.scrollTop = 0;
  document.body.classList.add('dpage-open');
  void page.offsetWidth;
  page.classList.add('show');
  secs.forEach(x => { if (x.key && s.sc[x.key] != null && PART_CHARTS[x.key]) PART_CHARTS[x.key](s); });   // drawn once visible, so they get their width
  $('#detailBack').focus({ preventScroll: true });
}
export function closeDetailPage(restoreFocus = true) {
  const page = $('#detailPage');
  if (page.hidden) return;
  hideTip();
  page.classList.remove('show');
  document.body.classList.remove('dpage-open');
  clearTimeout(page._closeT);
  page._closeT = setTimeout(() => { if (!page.classList.contains('show')) { page.hidden = true; $('#detailBody').innerHTML = ''; } }, calmMotion() ? 0 : DETAIL_SLIDE_MS);
  if (restoreFocus && page._opener && page._opener.isConnected) page._opener.focus({ preventScroll: true });
}
function setupDetailPage() {
  const page = $('#detailPage');
  if (!page) return;
  // Runs before the Score Card's own handler (capture), and only on phones
  $('#repScoreCard').addEventListener('click', e => {
    if (!isPhone() || !e.target.closest('[data-details]')) return;
    e.stopPropagation();
    openDetailPage();
  }, true);
  $('#detailBack').addEventListener('click', () => closeDetailPage());
  page.addEventListener('scroll', hideTip, { passive: true });
  // a word in "Words to review": back to the Report, at that word
  $('#detailBody').addEventListener('click', e => {
    const c = e.target.closest('[data-wi]'); if (!c || !S.currentSession) return;
    const i = +c.getAttribute('data-wi');
    closeDetailPage(false);
    seekWord(i);
    const el = $('#transcriptView [data-i="' + i + '"]');
    if (el) { el.scrollIntoView({ block: 'center' }); if (el.focus) el.focus({ preventScroll: true }); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !page.hidden) { e.stopPropagation(); closeDetailPage(); } }, true);
  matchMedia(PHONE_QUERY).addEventListener('change', e => { if (!e.matches) closeDetailPage(false); });
  // leaving the Report (top bar, nav) closes the page
  const reportObserver = new MutationObserver(() => { if (!$('#screenReport').classList.contains('active') && !($('#screenPractice').classList.contains('active') && $('#screenPractice').classList.contains('is-report'))) closeDetailPage(false); });
  [$('#screenReport'), $('#screenPractice')].forEach(el => reportObserver.observe(el, { attributes: true, attributeFilter: ['class'] }));
}

/* ---- 2. Script Studio ---- */
function fitStudioSelects() {
  if (!isPhone()) { $$('#screenScriptStudio .composer .csel-btn').forEach(b => { b.style.width = ''; }); return; }
  ['#composerTopic', '#composerDuration'].forEach(sel => {
    const native = $(sel), btn = $(sel + 'Btn'), v = btn && $('.v', btn);
    if (!native || !v || !btn.offsetParent) return;
    const keep = v.textContent;
    btn.style.width = 'max-content';
    let w = 0;
    [...native.options].forEach(o => { v.textContent = o.textContent; w = Math.max(w, btn.offsetWidth); });
    v.textContent = keep;
    btn.style.width = Math.ceil(w) + 'px';
  });
}
function setupStudio() {
  const feed = $('#chatFeed');
  if (!feed) return;
  // A tap on empty space in the feed (not on a bubble, card or button) folds a tall Composer and closes the keyboard
  feed.addEventListener('click', e => {
    if (!isPhone() || e.target.closest('.bubble, button, a, input, textarea, .msg-av')) return;
    const fold = $('#composerFold'), ta = $('#composerInput');
    if (fold && !fold.hidden && fold.getAttribute('aria-expanded') === 'true') fold.click();
    if (ta && document.activeElement === ta) ta.blur();
  });
  const studio = $('#screenScriptStudio');
  new MutationObserver(() => { if (studio.classList.contains('active')) requestAnimationFrame(fitStudioSelects); })
    .observe(studio, { attributes: true, attributeFilter: ['class'] });
  matchMedia(PHONE_QUERY).addEventListener('change', fitStudioSelects);
  if (document.fonts) document.fonts.ready.then(fitStudioSelects);
}

/* ---- 3. On-screen keyboard ---- */
const TYPED = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=button]):not([type=submit]), textarea, [contenteditable="true"]';
function keepFieldVisible() {
  const el = document.activeElement;
  if (!isPhone() || !el || !el.matches || !el.matches(TYPED)) return;
  if (el.closest('#helpPanel')) return;   // the Help Panel lifts itself above the keyboard: the page under it stays put
  const vv = window.visualViewport, r = el.getBoundingClientRect();
  const top = vv ? vv.offsetTop : 0, bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  if (r.top >= top + 8 && r.bottom <= bottom - 8) return;   // already in sight
  el.scrollIntoView({ block: r.height > (bottom - top) * .6 ? 'start' : 'center', behavior: calmMotion() ? 'auto' : 'smooth' });
}
function setupKeyboard() {
  const vv = window.visualViewport, root = document.documentElement;
  const sync = () => {
    // Space the keyboard takes from the bottom of the layout viewport (0 where the browser already shrinks the page for it)
    const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    const on = isPhone() && kb > 80;
    root.style.setProperty('--kb', on ? kb + 'px' : '0px');
    document.body.classList.toggle('kb-open', on || (isPhone() && !!document.activeElement && !!document.activeElement.matches && document.activeElement.matches(TYPED)));
  };
  if (vv) { vv.addEventListener('resize', () => { sync(); setTimeout(keepFieldVisible, 60); }); vv.addEventListener('scroll', sync); }
  document.addEventListener('focusin', e => { if (e.target.matches && e.target.matches(TYPED)) { sync(); setTimeout(keepFieldVisible, 320); } });
  document.addEventListener('focusout', () => setTimeout(sync, 0));
  sync();
}

/* ---- 4. Practice › Mine: the Mine List is a drawer under the Use Row, opened by the Mine List icon. On phones the
   drawer and its scrim move into the Use Row (in a clip box hanging under it), so they stay stuck to the row as it
   scrolls and slide out from the edge of the panel. It is open each time Mine comes into view; picking or editing
   a script, the scrim or Back closes it. ---- */
export function isMineDrawerOpen() { return $('#pickerMinePane').classList.contains('drawer-open'); }
let mineClip = null;   // made in setupMineDrawer
/* The clip box reaches from the Use Row down to the bottom of the screen */
function placeMineDrawer() {
  const row = $('#pStep1Go');
  if (row && mineClip) mineClip.style.setProperty('--mine-h', Math.max(120, Math.round(window.innerHeight - row.getBoundingClientRect().bottom - 8)) + 'px');
}
function moveMineDrawer() {
  const pane = $('#pickerMinePane'), row = $('#pStep1Go');
  if (isPhone()) { if (mineClip.parentNode !== row) { row.append(mineClip); mineClip.append($('#mineScrim'), $('#mineSide')); } }
  else if (mineClip.parentNode) { pane.prepend($('#mineSide')); pane.prepend($('#mineScrim')); mineClip.remove(); }
}
export function setMineDrawer(open) {
  const pane = $('#pickerMinePane');
  if (!pane) return;
  open = open && isPhone();
  if (open) placeMineDrawer();
  pane.classList.toggle('drawer-open', open);
  if (mineClip) mineClip.classList.toggle('drawer-open', open);
  $('#mineScrim').hidden = !open;
  $('#mineDrawerBtn').setAttribute('aria-expanded', String(open));
}
function setupMineDrawer() {
  const pane = $('#pickerMinePane');
  if (!pane) return;
  mineClip = document.createElement('div'); mineClip.className = 'mine-clip';
  moveMineDrawer();
  window.addEventListener('resize', () => { if (isMineDrawerOpen()) placeMineDrawer(); });
  $('#mineDrawerBtn').addEventListener('click', () => setMineDrawer(!isMineDrawerOpen()));
  $('#mineScrim').addEventListener('click', () => setMineDrawer(false));
  window.addEventListener('scroll', () => { if (isMineDrawerOpen()) placeMineDrawer(); }, { passive: true });
  $('#mineList').addEventListener('click', e => { if (e.target.closest('[data-act="open"], [data-act="edit"]')) setMineDrawer(false); });
  // Practice opened on Mine: the list is open
  let wasShown = false;
  const check = () => {
    const shown = !pane.hidden && $('#screenPractice').classList.contains('active') && !$('#pStep1').hidden;
    if (!shown) { if (isMineDrawerOpen()) setMineDrawer(false); }
    else if (!wasShown && isPhone()) setMineDrawer(true);   // each time Mine comes into view
    wasShown = shown;
  };
  const watch = new MutationObserver(check);
  watch.observe(pane, { attributes: true, attributeFilter: ['hidden'] });
  watch.observe($('#pStep1'), { attributes: true, attributeFilter: ['hidden'] });
  watch.observe($('#screenPractice'), { attributes: true, attributeFilter: ['class'] });
  matchMedia(PHONE_QUERY).addEventListener('change', e => { if (!e.matches) setMineDrawer(false); moveMineDrawer(); });
}

/* ---- 5. Floating controls (Rec Float, Eval Dock): drag with a finger, let go and they move to the nearest screen edge ---- */
const EDGE_GAP = 10, DRAG_START_PX = 6, TUCK_PX = 14;   // TUCK_PX: a finger this close to a side edge tucks the Eval Dock away
const DRAG_CLICK_MS = 400;   // a click this soon after a drag ends came from the drag
function clampToScreen(el, x, y) {
  const top = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 61) + EDGE_GAP;
  return [Math.min(Math.max(EDGE_GAP, x), window.innerWidth - el.offsetWidth - EDGE_GAP), Math.min(Math.max(top, y), window.innerHeight - el.offsetHeight - EDGE_GAP)];
}
/* Moves the element to the nearest of the four edges, keeping the other coordinate */
function snapToEdge(el, store, sidesOnly = false) {
  const r = el.getBoundingClientRect(), hh = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 61);
  const d = { left: r.left, right: window.innerWidth - r.right, top: r.top - hh, bottom: window.innerHeight - r.bottom };
  const edge = Object.keys(d).filter(k => !sidesOnly || k === 'left' || k === 'right').reduce((m, k) => (d[k] < d[m] ? k : m), 'right');
  let x = r.left, y = r.top;
  if (edge === 'left') x = 0; else if (edge === 'right') x = window.innerWidth; else if (edge === 'top') y = 0; else y = window.innerHeight;
  [x, y] = clampToScreen(el, x, y);
  el.classList.add('snap');
  el.style.left = x + 'px'; el.style.top = y + 'px';
  el.dataset.edge = edge;
  setTimeout(() => el.classList.remove('snap'), 300);
  try { localStorage.setItem(store, JSON.stringify({ x: x / window.innerWidth, y: y / window.innerHeight })); } catch { /* storage off: position is not kept */ }
}
function placeFloating(el, store, fallback) {
  let pos = null;
  try { pos = JSON.parse(localStorage.getItem(store) || 'null'); } catch { pos = null; }
  const [x, y] = clampToScreen(el, pos ? pos.x * window.innerWidth : fallback[0](el), pos ? pos.y * window.innerHeight : fallback[1](el));
  el.style.left = x + 'px'; el.style.top = y + 'px';
}
/* onDrop(overshoot): overshoot is how far the finger went past a screen edge (used to tuck the Eval Dock away) */
function makeDraggable(el, store, onDrop) {
  let start = null, moved = false;
  el.addEventListener('pointerdown', e => {
    if (!isPhone() || e.button > 0) return;
    const r = el.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
    moved = false;
  });
  el.addEventListener('pointermove', e => {
    if (!start || e.pointerId !== start.id) return;
    if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_START_PX) return;
    if (!moved) { moved = true; try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } el.classList.add('dragging'); }
    const [x, y] = clampToScreen(el, e.clientX - start.dx, e.clientY - start.dy);
    el.style.left = x + 'px'; el.style.top = y + 'px';
    e.preventDefault();
  });
  const end = e => {
    if (!start || e.pointerId !== start.id) return;
    start = null;
    if (!moved) return;
    el.classList.remove('dragging');
    const over = Math.max(-e.clientX, e.clientX - window.innerWidth, 0) + Math.max(0, TUCK_PX - Math.min(e.clientX, window.innerWidth - e.clientX));
    snapToEdge(el, store);
    if (onDrop) onDrop(over);
    // the click that follows a drag is not a tap; touch browsers often send no click after a drag,
    // so the blocker only waits a moment, or it would eat the next real tap
    const eat = ev => { ev.stopPropagation(); ev.preventDefault(); };
    el.addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => el.removeEventListener('click', eat, { capture: true }), DRAG_CLICK_MS);
    setTimeout(() => { moved = false; }, 0);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

/* Rec Float: shown on phones while recording; mirrors the timer, Pause/Resume and Stop of Voice Input */
function syncRecFloat() {
  const f = $('#recFloat'), pause = $('#recPause');
  if (!f || !pause) return;
  const on = isPhone() && !pause.hidden && $('#screenPractice').classList.contains('active');
  if (on && (f.hidden || f._leaving)) {
    f._leaving = false; f.getAnimations().forEach(a => a.cancel());
    f.hidden = false;
    placeFloating(f, 'psa.recFloat.v1', [el => window.innerWidth - el.offsetWidth, el => window.innerHeight * 0.55]);
    edgeSlide(f, false);   // slides in from the edge it sits at
  } else if (!on && !f.hidden && !f._leaving) {
    f._leaving = true;
    edgeSlide(f, true, () => { if (f._leaving) { f.hidden = true; f._leaving = false; } });
  }
  $('#recFloatTime').textContent = $('#recTimer').textContent;
  const paused = /resume/i.test(pause.textContent);
  f.classList.toggle('paused', paused);
  $('#recFloatPause').innerHTML = paused ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  $('#recFloatPause').setAttribute('aria-label', T(paused ? 'practice.resume' : 'practice.pause'));
}
function setupRecFloat() {
  const f = $('#recFloat');
  if (!f) return;
  makeDraggable(f, 'psa.recFloat.v1');
  $('#recFloatPause').addEventListener('click', () => $('#recPause').click());
  $('#recFloatStop').addEventListener('click', () => $('#recBtn').click());
  const watch = new MutationObserver(syncRecFloat);
  watch.observe($('#recTimer'), { childList: true, characterData: true, subtree: true });
  watch.observe($('#recPause'), { attributes: true, childList: true, subtree: true });
  watch.observe($('#screenPractice'), { attributes: true, attributeFilter: ['class'] });
  matchMedia(PHONE_QUERY).addEventListener('change', syncRecFloat);
  window.addEventListener('resize', () => { if (!f.hidden) snapToEdge(f, 'psa.recFloat.v1'); });
}

/* Eval Dock on phones: draggable; the arrow, or pushing it into a side edge, tucks it down to the percent alone; a tap brings it back */
function setDockDeep(deep) {
  const dock = $('#evDock');
  dock.classList.toggle('ev-deep', deep);
  if (deep) { dock.classList.remove('open'); $('#evDockBody').hidden = true; $('#evDockHead').setAttribute('aria-expanded', 'false'); }
  $('#evDockHead').setAttribute('aria-label', deep ? T('eval.dockShow') : '');
  if (!deep) $('#evDockHead').removeAttribute('aria-label');
  requestAnimationFrame(() => { if (dock.classList.contains('placed')) snapToEdge(dock, 'psa.evDock.v1', deep); });   // tucked: always against a side
}
function setupEvalDock() {
  const dock = $('#evDock');
  if (!dock) return;
  makeDraggable(dock, 'psa.evDock.v1', over => { if (over > 0 && !dock.classList.contains('ev-deep')) setDockDeep(true); });
  $('#evDockHide').addEventListener('click', e => { e.stopPropagation(); setDockDeep(true); });
  // a tap on the tucked dock opens it to its normal size, not the steps
  dock.addEventListener('click', e => {
    if (!dock.classList.contains('ev-deep') || !e.target.closest('#evDockHead')) return;
    e.stopPropagation(); setDockDeep(false);
  }, true);
  // each time the dock appears on a phone it goes to its last place
  new MutationObserver(() => {
    if (dock.hidden || !isPhone()) { dock.classList.remove('placed', 'ev-deep'); dock.style.left = dock.style.top = ''; return; }
    if (dock.classList.contains('placed')) return;
    dock.classList.add('placed');
    placeFloating(dock, 'psa.evDock.v1', [el => window.innerWidth - el.offsetWidth, el => window.innerHeight - el.offsetHeight]);
    setDockDeep(true);   // phones start with the dock tucked away: the percent alone
  }).observe(dock, { attributes: true, attributeFilter: ['hidden'] });
  // opening the steps makes the card wider: keep it on screen
  let wasOpen = false;
  new MutationObserver(() => {
    const open = dock.classList.contains('open');
    if (open === wasOpen) return;
    wasOpen = open;
    if (dock.classList.contains('placed')) setTimeout(() => snapToEdge(dock, 'psa.evDock.v1'), 320);
  }).observe(dock, { attributes: true, attributeFilter: ['class'] });
}

/* ---- 6. Copy Message: a long press on a message (Help Feed, Chat Feed) offers Copy message ---- */
const HOLD_MS = 500, HOLD_SLOP_PX = 10;
const MESSAGE = '#helpFeed .help-msg:not(.typing), #chatFeed .bubble';
function messageText(msg) {
  const c = msg.cloneNode(true);
  $$('.who, .acts, button, .fb-btn, .msg-av, svg', c).forEach(x => x.remove());
  return c.innerText.replace(/\n{3,}/g, '\n\n').trim();
}
function closeCopyMenu() { const m = $('#copyMsgMenu'); if (m) m.remove(); }
function openCopyMenu(msg, x, y) {
  closeCopyMenu();
  const text = messageText(msg);
  if (!text) return;
  const m = document.createElement('div');
  m.id = 'copyMsgMenu'; m.className = 'copy-msg-menu'; m.setAttribute('role', 'menu');
  m.innerHTML = '<button type="button" role="menuitem">' + esc(T('common.copyMessage')) + '</button>';
  document.body.appendChild(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.min(Math.max(8, x - w / 2), innerWidth - w - 8) + 'px';
  m.style.top = Math.max(8, y - h - 14) + 'px';
  $('button', m).addEventListener('click', () => {
    closeCopyMenu();
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => toast(T('common.copied')), () => toast(T('script.copyFail'), true));
    else toast(T('script.copyFail'), true);
  });
  $('button', m).focus({ preventScroll: true });
}
function setupCopyMessage() {
  let hold = null;
  const cancel = () => { if (hold) { clearTimeout(hold.t); hold = null; } };
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('#copyMsgMenu')) closeCopyMenu();
    const msg = isPhone() && e.pointerType !== 'mouse' && e.target.closest(MESSAGE);
    if (!msg || e.target.closest('button, a, input, textarea')) return;
    cancel();
    hold = { x: e.clientX, y: e.clientY, t: setTimeout(() => { hold = null; if (navigator.vibrate) navigator.vibrate(15); openCopyMenu(msg, e.clientX, e.clientY); }, HOLD_MS) };
  }, true);
  document.addEventListener('pointermove', e => { if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > HOLD_SLOP_PX) cancel(); }, true);
  ['pointerup', 'pointercancel', 'scroll'].forEach(ev => document.addEventListener(ev, cancel, true));
  // the phone's own long-press menu is not shown on messages
  document.addEventListener('contextmenu', e => { if (isPhone() && e.target.closest(MESSAGE)) e.preventDefault(); });
}

export function setupMobileUi() {
  setupCopyMessage();
  setupDetailPage();
  setupStudio();
  setupKeyboard();
  setupMineDrawer();
  setupRecFloat();
  setupEvalDock();
}
