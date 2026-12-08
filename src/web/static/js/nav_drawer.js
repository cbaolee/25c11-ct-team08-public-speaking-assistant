import { T } from './i18n.js';
import { S } from './state.js';
import { $, $$, esc } from './utils.js';

/* ---------- nav drawer (phones) ----------
   At 720px and below the main nav (#nav) leaves the top bar and becomes a drawer that slides in from the
   left. The Nav Toggle (#navToggle) opens it; picking a screen, tapping the Nav Scrim or Esc closes it.
   Wider screens never use any of this: the toggle and the scrim stay display: none there. */
export const MOBILE_NAV_QUERY = '(max-width: 720px)';

export function isNavDrawerOpen() { return document.body.classList.contains('nav-open'); }

/* ---- Nav Tree: under the four screens, the page open now sits under its parent screen (indented), and a
   page that only scrolls lists its section headings under its name. Tapping a page opens it, tapping a
   heading scrolls there. Built again each time the drawer opens, from where the user is now, so going
   back to one of the four screens folds it away. ---- */
const ROOTS = ['home', 'scriptStudio', 'practice', 'schedule'];
const hh = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 61;
/* The chain of pages under a root screen, from the root down: [root, page, page...] */
function treePath() {
  if (ROOTS.includes(S.screen)) return [S.screen];
  const root = ROOTS.includes(S.from) ? S.from : 'home';
  const path = [root, S.screen];
  if (S.screen === 'report' && !$('#detailPage').hidden) path.push('detail');
  return path;
}
const PAGE_NAME = {
  report: () => $('#repH').textContent, guide: () => T('top.guide'), profile: () => $('#profH').textContent,
  settings: () => T('settings.title'), detail: () => T('part.title')
};
/* Section headings of a page that only scrolls: [{ label, sub, go() }]; sub: one more indent, under the heading before it */
function headingsOf(page) {
  if (page === 'guide') {
    return $$('#guideToc a').map(a => ({ label: a.textContent.replace(/^\s*[\d?]+(?=\D)/, '').trim(), sub: !a.classList.contains('g-toc-top'), go: () => {
      const el = document.getElementById(a.getAttribute('href').slice(1));
      if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - hh() - 20, behavior: calm() ? 'auto' : 'smooth' });
    } }));
  }
  if (page === 'detail') {
    return $$('#detailBody .dpage-sec').map(sec => ({ label: $('h2', sec).textContent, go: () => $('#detailPage').scrollTo({ top: sec.offsetTop - 8, behavior: calm() ? 'auto' : 'smooth' }) }));
  }
  return [];
}
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let treeActions = [];
function buildTree() {
  const nav = $('#nav');
  $$('.nav-tree', nav).forEach(x => x.remove());
  treeActions = [];
  const path = treePath();
  if (path.length < 2) return;
  const html = [];
  path.slice(1).forEach((page, i) => {
    const cur = i === path.length - 2;
    const open = () => {
      if (page === 'report' && !$('#detailPage').hidden) $('#detailBack').click();   // back up from the Detail Page
      else if (cur) window.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' });
    };
    treeActions.push(open);
    html.push('<button type="button" class="nav-tree nav-tree-page" style="--lvl:' + (i + 1) + '" data-tree="' + (treeActions.length - 1) + '"' + (cur ? ' aria-current="location"' : '') + '>' + esc(PAGE_NAME[page]()) + '</button>');
    if (cur) headingsOf(page).forEach(h => {
      treeActions.push(h.go);
      html.push('<button type="button" class="nav-tree nav-tree-sec" style="--lvl:' + (i + 2 + (h.sub ? 1 : 0)) + '" data-tree="' + (treeActions.length - 1) + '">' + esc(h.label) + '</button>');
    });
  });
  $('[data-go="' + path[0] + '"]', nav).insertAdjacentHTML('afterend', html.join(''));
}

export function openNavDrawer() {
  const nav = $('#nav');
  if (!nav || nav.hidden || !matchMedia(MOBILE_NAV_QUERY).matches) return;
  buildTree();
  document.body.classList.add('nav-open');
  $('#navToggle').setAttribute('aria-expanded', 'true');
  ($('#nav [aria-current="page"]') || $('#nav button')).focus();
}

export function closeNavDrawer(focusToggle) {
  if (!isNavDrawerOpen()) return;
  document.body.classList.remove('nav-open');
  $('#navToggle').setAttribute('aria-expanded', 'false');
  if (focusToggle) $('#navToggle').focus();
}

export function setupNavDrawer() {
  const toggle = $('#navToggle'), nav = $('#nav');
  if (!toggle || !nav) return;
  toggle.addEventListener('click', () => { if (isNavDrawerOpen()) closeNavDrawer(true); else openNavDrawer(); });
  $('#navScrim').addEventListener('click', () => closeNavDrawer(true));
  nav.addEventListener('click', e => {
    if (e.target.closest('[data-go]')) { closeNavDrawer(false); return; }   // go() itself runs from the delegated click in main.js
    const t = e.target.closest('[data-tree]');
    if (t) { const act = treeActions[+t.getAttribute('data-tree')]; closeNavDrawer(false); if (act) act(); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && isNavDrawerOpen()) { e.stopPropagation(); closeNavDrawer(true); } }, true);
  matchMedia(MOBILE_NAV_QUERY).addEventListener('change', e => { if (!e.matches) closeNavDrawer(false); });
  new MutationObserver(() => { if (nav.hidden) closeNavDrawer(false); }).observe(nav, { attributes: true, attributeFilter: ['hidden'] });   // log out
}
