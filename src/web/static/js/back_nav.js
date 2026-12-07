import { T } from './i18n.js';
import { isMineDrawerOpen, isPhone, setMineDrawer } from './mobile_ui.js';
import { closeNavDrawer, isNavDrawerOpen } from './nav_drawer.js';
import { go } from './nav.js';
import { isOpeningReport } from './screens/history.js';
import { goStep, practiceAgain, minimizeEval } from './screens/practice.js';
import { closeWordCoach } from './screens/word_coach.js';
import { S } from './state.js';
import { closeUserMenu } from './top_bar.js';
import { closeModal, openCsel, toast } from './ui.js';
import { $, $$ } from './utils.js';

/* ---------- Back Icon, Close Icon and the phone's Back button ----------
   1. Every window (.mbg) gets a Close Icon in its top right corner. Phones show it and hide the
      text Close button; wider screens keep the text button and never show the icon.
   2. The phone's Back button closes what is on top (a list, a menu, a window, a page), then goes
      back one step, like the Back Icon or Close Icon there. On Home it shows the Exit Hint first:
      the next press leaves the app. */
const EXIT_HINT_MS = 2000;
const NO_CLOSE_ICON = ['evaluatingOverlay', 'baselineGate'];   // these windows end through their own buttons
const CLOSE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

/* ---- 1. Close Icon in every window ---- */
/* The text Close button of a window, if it has one (Cancel and other buttons are not it) */
const textClose = m => $$('.box [data-close], .box .close-text', m).find(b => !b.classList.contains('close-icon') && (b.getAttribute('data-t') === 'common.close' || b.classList.contains('close-text')));
export function closeTop(m) {
  if (m._lock) return;
  const txt = textClose(m);
  if (txt) txt.click();
  else closeModal(m.id);
}
function addCloseIcons() {
  $$('.mbg').forEach(m => {
    const box = $('.box', m);
    if (!box || NO_CLOSE_ICON.includes(m.id) || m.id === 'scriptReader' || $('.close-icon', box)) return;   // Script Reader: its own Close Icon in the tool row
    const txt = textClose(m);
    if (txt) txt.classList.add('close-text');
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'close-icon';
    b.setAttribute('aria-label', T('common.close')); b.title = T('common.close');
    b.innerHTML = CLOSE_SVG;
    b.addEventListener('click', () => closeTop(m));
    box.prepend(b);
  });
}

/* ---- 2. The phone's Back button ----
   Browsers skip a history entry when the page adds another on top of it with no tap in between, so at
   most one entry is added per tap or key press, until there is one per step Back can take (see depth)
   plus one guard entry. A press pops one entry and stepBack closes one layer, so the two stay in step. */
let tapPushed = false;
let entries = 0, ignorePops = 0, exitAt = 0;
const shown = el => el && !el.hidden && el.offsetParent !== null;
const open = sel => { const el = $(sel); return !!el && !el.hidden; };
const practiceStep = () => (S.practiceReport ? 3 : S.choosing || !S.texts[S.pickerTab] ? 1 : 2);
const studioSavedOpen = () => { const b = $('#studioSavedButton'); return !!b && b.getAttribute('aria-expanded') === 'true'; };
/* How many presses of Back lead to Home with nothing open */
function depth() {
  let d = [openCsel, open('#userMenu'), isNavDrawerOpen(), isMineDrawerOpen(), open('#wordCoach'), studioSavedOpen(), open('#helpPanel'), open('#detailPage'), open('#histDetail')].filter(Boolean).length;
  d += S.modal.length;
  if (S.modal.includes('scriptReader') && $('#mrMenu').classList.contains('open')) d++;
  if (S.modal.includes('settingsModal') && $('.settings-box').classList.contains('detail')) d++;
  if (S.view !== 'app') return d + (shown($('#authBack')) ? 1 : 0);
  if (S.screen === 'home') return d + (isOpeningReport() ? 1 : 0);   // a report still loading: its Back step is added during the tap
  if (S.screen === 'practice') return d + practiceStep();
  return d + 1 + (S.from && S.from !== 'home' && S.from !== S.screen ? 1 : 0);
}
/* Closes the top layer; false when nothing was open and the screen is already Home */
function stepBack() {
  if (openCsel) { openCsel.close(); return true; }
  if (!$('#userMenu').hidden) { closeUserMenu(true); return true; }
  if (isNavDrawerOpen()) { closeNavDrawer(true); return true; }
  if (isMineDrawerOpen()) { setMineDrawer(false); return true; }
  if (!$('#wordCoach').hidden) { closeWordCoach(); return true; }
  if (studioSavedOpen()) { $('#studioSavedButton').click(); return true; }
  const top = S.modal[S.modal.length - 1];
  if (top) {
    const m = $('#' + top);
    if (top === 'scriptReader' && $('#mrMenu').classList.contains('open')) { $('#mrMoreButton').click(); return true; }
    if (top === 'settingsModal' && $('.settings-box').classList.contains('detail')) { const b = $$('#settingsDetail [data-settings-back]').find(shown); if (b) { b.click(); return true; } }
    if (top === 'evaluatingOverlay') { minimizeEval(); return true; }   // an evaluation is running: Cancel is the way out
    if (top === 'scriptReader') { $('#scriptReader [data-close]').click(); return true; }
    closeTop(m);
    return true;
  }
  if (!$('#helpPanel').hidden) { $('#helpClose').click(); return true; }
  if (!$('#detailPage').hidden) { $('#detailBack').click(); return true; }
  if ($('#histDetail') && !$('#histDetail').hidden) { $('#histBack').click(); return true; }   // a report opened in History
  if (S.view !== 'app') {
    const authBack = $('#authBack');
    if (shown(authBack)) { authBack.click(); return true; }
    return false;
  }
  if (S.screen === 'home') return false;
  if (S.screen === 'practice' && S.practiceReport) { practiceAgain(); return true; }
  if (S.screen === 'practice' && !S.evaluation && practiceStep() > 1) { if (!S.rec) goStep(practiceStep() - 1); return true; }   // one step back; nothing while recording
  const back = $$('#screen' + S.screen.charAt(0).toUpperCase() + S.screen.slice(1) + ' [data-back]').find(shown);
  if (back) back.click(); else go('home');
  return true;
}
function push() { entries++; history.pushState({ psaBack: entries }, ''); }
/* After a tap: as many entries as Back steps, plus the guard */
function sync() {
  if (!isPhone() || ignorePops) return;
  const want = depth() + 1;
  if (want > entries && !tapPushed) { tapPushed = true; push(); }   // one per tap: a second would hide the first
  if (want < entries) { const n = entries - want; ignorePops++; entries = want; history.go(-n); }   // closed by tap: drop the spare entries
}
function onPop(e) {
  if (ignorePops) { ignorePops--; return; }
  entries = (e.state && e.state.psaBack) || 0;
  if (!isPhone()) return;
  if (stepBack()) { if (!entries) push(); return; }
  if (entries) return;   // Home already: a spare entry is used up quietly
  if (Date.now() - exitAt < EXIT_HINT_MS) { history.back(); return; }
  exitAt = Date.now();
  toast(T('nav.exitHint'));
  push();   // added without a tap: the browser skips the entry under it, so the next press leaves
}
export function setupBackNav() {
  addCloseIcons();
  if (typeof history === 'undefined' || !history.pushState) return;   // no session history (tests): only the Close Icons
  entries = (history.state && history.state.psaBack) || 0;   // a reload keeps the entries
  window.addEventListener('popstate', onPop);
  // after the tap's own handlers, and again once a page that loads first (a report) is shown; a tap's activation lasts a few seconds
  const later = () => { tapPushed = false; [0, 800, 2500].forEach(ms => setTimeout(sync, ms)); };
  document.addEventListener('click', later, true);
  document.addEventListener('keyup', later, true);
}
