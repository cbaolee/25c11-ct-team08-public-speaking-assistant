import { $ } from './utils.js';

/* ---------- nav drawer (phones) ----------
   At 720px and below the main nav (#nav) leaves the top bar and becomes a drawer that slides in from the
   left. The Nav Toggle (#navToggle) opens it; picking a screen, tapping the Nav Scrim or Esc closes it.
   Wider screens never use any of this: the toggle and the scrim stay display: none there. */
export const MOBILE_NAV_QUERY = '(max-width: 720px)';

export function isNavDrawerOpen() { return document.body.classList.contains('nav-open'); }

export function openNavDrawer() {
  const nav = $('#nav');
  if (!nav || nav.hidden || !matchMedia(MOBILE_NAV_QUERY).matches) return;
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
  nav.addEventListener('click', e => { if (e.target.closest('[data-go]')) closeNavDrawer(false); });   // go() itself runs from the delegated click in main.js
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && isNavDrawerOpen()) { e.stopPropagation(); closeNavDrawer(true); } }, true);
  matchMedia(MOBILE_NAV_QUERY).addEventListener('change', e => { if (!e.matches) closeNavDrawer(false); });
  new MutationObserver(() => { if (nav.hidden) closeNavDrawer(false); }).observe(nav, { attributes: true, attributeFilter: ['hidden'] });   // log out
}
