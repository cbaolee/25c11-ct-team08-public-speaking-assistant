import { T } from './i18n.js';
import { hideTip } from './charts.js';
import { sh } from './data.js';
import { BAND_PILL, PART_BODY, PART_CHARTS, PART_KEYS, bandOf, keyNumbersHtml, seekWord } from './screens/report.js';
import { S } from './state.js';
import { $, $$, esc } from './utils.js';

/* ---------- phone-only behaviour (720px and below) ----------
   Everything here checks isPhone() first, so wider screens keep their own layout and behaviour.
   1. Home: the Pace, pitch and clarity charts fold away behind a chevron (Details Fold), folded at first.
   2. Report: View details opens the Detail Page (slides in from the right) instead of Component Detail.
   3. Script Studio: tapping empty space in the Chat Feed makes the Composer small again; Category and
      Duration lists are as wide as their longest choice.
   4. Text boxes stay visible above the on-screen keyboard (--kb is the keyboard height). */
export const PHONE_QUERY = '(max-width: 720px)';
export const isPhone = () => matchMedia(PHONE_QUERY).matches;
const calmMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---- 1. Details Fold on Home ---- */
function setDetailsOpen(open) {
  const grid = $('#homeDetails'), btn = $('#detailsFold');
  if (!grid || !btn) return;
  btn.setAttribute('aria-expanded', String(open));
  btn.setAttribute('aria-label', T(open ? 'home.detailsHide' : 'home.detailsShow'));
  if (!isPhone()) { grid.classList.remove('folded'); grid.style.maxHeight = ''; return; }
  // The charts keep their width while folded (max-height, not display: none), so they are drawn at the right size
  if (open) {
    grid.classList.remove('folded');
    grid.style.maxHeight = grid.scrollHeight + 'px';
    clearTimeout(grid._foldT);
    grid._foldT = setTimeout(() => { grid.style.maxHeight = 'none'; }, calmMotion() ? 0 : 420);
  } else {
    grid.style.maxHeight = grid.scrollHeight + 'px'; void grid.offsetHeight;
    grid.classList.add('folded');
    grid.style.maxHeight = '0px';
  }
}
function setupDetailsFold() {
  const btn = $('#detailsFold');
  if (!btn) return;
  btn.addEventListener('click', () => setDetailsOpen(btn.getAttribute('aria-expanded') !== 'true'));
  setDetailsOpen(false);
  matchMedia(PHONE_QUERY).addEventListener('change', () => setDetailsOpen(false));
}

/* ---- 2. Detail Page on the Report ---- */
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
function markTocItem() {
  const page = $('#detailPage'), secs = $$('#detailBody .dpage-sec');
  if (page.hidden || !secs.length) return;
  const line = $('.dpage-bar', page).getBoundingClientRect().bottom + 24;
  let cur = secs[0];
  secs.forEach(sec => { if (sec.getBoundingClientRect().top <= line) cur = sec; });
  if (page.scrollTop + page.clientHeight >= page.scrollHeight - 2) cur = secs[secs.length - 1];   // bottom reached: the last part
  $$('#detailToc button').forEach(b => {
    const on = b.getAttribute('data-sec') === cur.id;
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
}
function setTocOpen(open) {
  const toc = $('#detailToc');
  toc.hidden = !open;
  $('#detailTocButton').setAttribute('aria-expanded', String(open));
  if (open) markTocItem();
}
export function openDetailPage() {
  const s = S.currentSession;
  if (!s || s.sc.status !== 'ok') return;
  hideTip();
  $('#mpartBody').innerHTML = '';   // the chart ids live in one place at a time
  const page = $('#detailPage'), secs = detailSections(s);
  $('#detailBody').innerHTML = secs.map(x => '<section class="dpage-sec" id="' + x.id + '" aria-labelledby="' + x.id + 'H"><h2 id="' + x.id + 'H">' + esc(x.title) + '</h2>' + x.html + '</section>').join('');
  $('#detailToc').innerHTML = secs.map(x => '<button type="button" data-sec="' + x.id + '">' + esc(x.title) + '</button>').join('');
  setTocOpen(false);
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
  setTocOpen(false);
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
  $('#detailTocButton').addEventListener('click', e => { e.stopPropagation(); setTocOpen($('#detailToc').hidden); });
  $('#detailToc').addEventListener('click', e => {
    const b = e.target.closest('[data-sec]'); if (!b) return;
    const sec = $('#' + b.getAttribute('data-sec')), bar = $('.dpage-bar', page);
    setTocOpen(false);
    page.scrollTo({ top: sec.offsetTop - bar.offsetHeight - 8, behavior: calmMotion() ? 'auto' : 'smooth' });
  });
  page.addEventListener('click', e => { if (!$('#detailToc').hidden && !e.target.closest('#detailToc')) setTocOpen(false); });
  page.addEventListener('scroll', () => { hideTip(); if (!$('#detailToc').hidden) markTocItem(); }, { passive: true });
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
  new MutationObserver(() => { if (!$('#screenReport').classList.contains('active')) closeDetailPage(false); })
    .observe($('#screenReport'), { attributes: true, attributeFilter: ['class'] });
}

/* ---- 3. Script Studio ---- */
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

/* ---- 4. On-screen keyboard ---- */
const TYPED = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=button]):not([type=submit]), textarea, [contenteditable="true"]';
function keepFieldVisible() {
  const el = document.activeElement;
  if (!isPhone() || !el || !el.matches || !el.matches(TYPED)) return;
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

/* ---- 5. Practice › Mine: the fold arrow sits in the "x / 10 saved" row; picking or editing a script folds the list ---- */
function placeMineFold() {
  const fold = $('#mineFold'), left = $('#pStep1Go .use-left'), side = $('.mine-side');
  if (!fold || !left || !side) return;
  if (isPhone()) { if (fold.parentElement !== left) left.prepend(fold); }
  else if (fold.parentElement !== side) side.prepend(fold);
}
function setupMineFold() {
  placeMineFold();
  matchMedia(PHONE_QUERY).addEventListener('change', placeMineFold);
  const list = $('#mineList');
  if (!list) return;
  list.addEventListener('click', e => {
    if (!isPhone() || !e.target.closest('[data-act="open"], [data-act="edit"]')) return;
    if (!$('#pickerMinePane').classList.contains('list-folded')) $('#mineFold').click();
    setTimeout(() => $('.mine-view').scrollIntoView({ block: 'start', behavior: calmMotion() ? 'auto' : 'smooth' }), calmMotion() ? 0 : 600);
  });
}

/* ---- 6. Floating controls (Rec Float, Eval Dock): drag with a finger, let go and they move to the nearest screen edge ---- */
const EDGE_GAP = 10, DRAG_START_PX = 6, TUCK_PX = 14;   // TUCK_PX: a finger this close to a side edge tucks the Eval Dock away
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
    // the click that follows a drag is not a tap
    el.addEventListener('click', ev => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true });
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
  if (on && f.hidden) {
    f.hidden = false;
    placeFloating(f, 'psa.recFloat.v1', [el => window.innerWidth - el.offsetWidth, el => window.innerHeight * 0.55]);
  } else if (!on) f.hidden = true;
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
    placeFloating(dock, 'psa.evDock.v1', [el => window.innerWidth - el.offsetWidth, () => 0]);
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

export function setupMobileUi() {
  setupDetailsFold();
  setupDetailPage();
  setupStudio();
  setupKeyboard();
  setupMineFold();
  setupRecFloat();
  setupEvalDock();
}
