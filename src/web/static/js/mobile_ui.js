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

export function setupMobileUi() {
  setupDetailsFold();
  setupDetailPage();
  setupStudio();
}
