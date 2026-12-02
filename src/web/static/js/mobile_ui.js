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

export function setupMobileUi() {
  setupDetailsFold();
}
