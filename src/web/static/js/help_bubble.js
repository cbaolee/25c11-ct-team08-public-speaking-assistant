import { S } from './state.js';
import { edgeSlide } from './ui.js';
import { $ } from './utils.js';

/* ---------- Help Bubble ----------
   The round button with the app logo that opens the Help Panel. Shown on every screen after log in
   (never on Landing). Drag it with a mouse or a finger; let go and it moves to the nearest screen
   edge, like the Rec Float and the Eval Dock. Its place is kept per user in localStorage.
   It hides while recording, while the Evaluating Overlay, App Loader or Busy Overlay is shown, and
   it moves out of the way of the Rec Float, Eval Dock and Write Queue Notice. */
const EDGE_GAP = 12, DRAG_START_PX = 6, DRAG_START_TOUCH_PX = 10, SNAP_MS = 300;
const TAP_CLICK_MS = 600;   // the click a browser sends after a tap or a drag comes within this time: it is not a new tap
const OTHERS = ['#recFloat', '#evDock', '#writeQueueNote'];   // floating parts the bubble must not cover
let wasShown = false, onOpen = () => {}, ignoreClickUntil = 0;

const storeKey = () => 'psa.helpBubble.v1.' + (S.user ? S.user.id : 'anon');
const topLimit = () => (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 61) + EDGE_GAP;

function clamp(el, x, y) {
  return [Math.min(Math.max(EDGE_GAP, x), window.innerWidth - el.offsetWidth - EDGE_GAP),
    Math.min(Math.max(topLimit(), y), window.innerHeight - el.offsetHeight - EDGE_GAP)];
}
function place(el, x, y) { el.style.left = x + 'px'; el.style.top = y + 'px'; }

/* Moves down (or up near the bottom) until no visible Rec Float, Eval Dock or Write Queue Notice is under it */
function clearOfOthers(el, x, y) {
  const w = el.offsetWidth, h = el.offsetHeight;
  const boxes = OTHERS.map(s => $(s)).filter(o => o && !o.hidden && o.offsetWidth).map(o => o.getBoundingClientRect());
  const hits = yy => boxes.find(b => x < b.right + EDGE_GAP && x + w > b.left - EDGE_GAP && yy < b.bottom + EDGE_GAP && yy + h > b.top - EDGE_GAP);
  for (let tries = 0, b = hits(y); b && tries < boxes.length + 1; tries++, b = hits(y)) {
    const below = b.bottom + EDGE_GAP, above = b.top - EDGE_GAP - h;
    y = below + h <= window.innerHeight - EDGE_GAP ? below : above;
  }
  return clamp(el, x, y);
}

function save(x, y) {
  try { localStorage.setItem(storeKey(), JSON.stringify({ x: x / window.innerWidth, y: y / window.innerHeight })); } catch { /* storage off: place is not kept */ }
}
/* Nearest of the four edges, keeping the other coordinate */
function snap(el, keep = true) {
  const r = { left: parseFloat(el.style.left) || 0, top: parseFloat(el.style.top) || 0 };
  r.right = r.left + el.offsetWidth; r.bottom = r.top + el.offsetHeight;
  const d = { left: r.left, right: window.innerWidth - r.right, top: r.top - topLimit(), bottom: window.innerHeight - r.bottom };
  const edge = Object.keys(d).reduce((m, k) => (d[k] < d[m] ? k : m), 'right');
  let x = r.left, y = r.top;
  if (edge === 'left') x = 0; else if (edge === 'right') x = window.innerWidth; else if (edge === 'top') y = 0; else y = window.innerHeight;
  [x, y] = clamp(el, x, y);
  [x, y] = clearOfOthers(el, x, y);
  el.classList.add('snap');
  place(el, x, y);
  el.dataset.edge = edge;
  setTimeout(() => el.classList.remove('snap'), SNAP_MS);
  if (keep) save(x, y);
}
function restore(el) {
  let pos = null;
  try { pos = JSON.parse(localStorage.getItem(storeKey()) || 'null'); } catch { pos = null; }
  const x = pos ? pos.x * window.innerWidth : window.innerWidth;   // first time: bottom right corner
  const y = pos ? pos.y * window.innerHeight : window.innerHeight;
  place(el, ...clamp(el, x, y));
  snap(el, false);
}

/* Back to its saved place (after the Help Panel lifted it above the on-screen keyboard) */
export function homeHelpBubble() {
  const el = $('#helpBubble');
  if (el && !el.hidden && !el.classList.contains('dragging')) restore(el);
}
/* Moves it up to top y for now, without saving: the Help Panel lifts it with itself above the keyboard */
export function liftHelpBubble(y) {
  const el = $('#helpBubble');
  if (!el || el.hidden) return;
  el.classList.add('snap');
  place(el, parseFloat(el.style.left) || 0, Math.max(topLimit(), y));
  setTimeout(() => el.classList.remove('snap'), SNAP_MS);
}

/* Whether the bubble may show now */
function allowed() {
  if (!S.user || $('#viewApp').hidden) return false;
  const recording = $('#recPause') && !$('#recPause').hidden;
  const evaluating = $('#evaluatingOverlay') && $('#evaluatingOverlay').classList.contains('show');
  const loading = !$('#appLoader').hidden || !$('#busyOverlay').hidden;
  return !recording && !evaluating && !loading;
}
const recording = () => $('#recPause') && !$('#recPause').hidden;
const onPhone = () => matchMedia('(max-width: 720px)').matches;
export function syncHelpBubble() {
  const el = $('#helpBubble');
  if (!el) return;
  const ok = allowed(), show = ok && !el.classList.contains('panel-full');
  // phones, Record and Stop: the bubble slides out past its edge, and back in, instead of blinking
  const slide = onPhone() && (recording() || el._slidOut);
  if (!show && wasShown && slide && !el.hidden) { el._slidOut = true; edgeSlide(el, true, () => { if (!allowed()) el.hidden = true; }); }
  else if (show || !el._slidOut) el.hidden = !show;   // sliding out: it hides itself at the end
  if (show && !wasShown) { restore(el); if (el._slidOut) edgeSlide(el, false); el._slidOut = false; }   // each time it appears (also after log in as another user) it goes to its saved place
  else if (show) place(el, ...clearOfOthers(el, parseFloat(el.style.left) || 0, parseFloat(el.style.top) || 0));
  wasShown = show;
  document.dispatchEvent(new CustomEvent('help:bubble', { detail: { shown: show, allowed: ok } }));
}

function makeDraggable(el) {
  let start = null, moved = false;
  el.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    const r = el.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId, slop: e.pointerType === 'mouse' ? DRAG_START_PX : DRAG_START_TOUCH_PX };
    // touch: no emulated mousedown after the tap, or it would focus the bubble and take focus from the opened panel
    if (e.pointerType !== 'mouse') e.preventDefault();
    moved = false;
  });
  el.addEventListener('pointermove', e => {
    if (!start || e.pointerId !== start.id) return;
    if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < start.slop) return;
    if (!moved) { moved = true; try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } el.classList.add('dragging'); }
    place(el, ...clamp(el, e.clientX - start.dx, e.clientY - start.dy));
    document.dispatchEvent(new CustomEvent('help:dragging'));   // an open Help Panel goes along
    e.preventDefault();
  });
  /* A tap opens the panel on pointerup. The click that the browser may (or may not) send after a tap or a drag
     is ignored for a moment: touch browsers differ here, so the open never waits for that click. */
  const end = e => {
    if (!start || e.pointerId !== start.id) return;
    start = null;
    ignoreClickUntil = Date.now() + TAP_CLICK_MS;
    if (!moved) { if (e.type === 'pointerup') onOpen(); return; }
    el.classList.remove('dragging');
    snap(el);
    document.dispatchEvent(new CustomEvent('help:moved'));
    setTimeout(() => { moved = false; }, 0);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  // keyboard: arrow keys move it along its edge in steps
  el.addEventListener('keydown', e => {
    const step = { ArrowUp: [0, -40], ArrowDown: [0, 40], ArrowLeft: [-40, 0], ArrowRight: [40, 0] }[e.key];
    if (!step || !e.altKey) return;
    e.preventDefault();
    place(el, ...clamp(el, (parseFloat(el.style.left) || 0) + step[0], (parseFloat(el.style.top) || 0) + step[1]));
    snap(el);
    document.dispatchEvent(new CustomEvent('help:moved'));
  });
}

/* open: called when the bubble is tapped (help_panel.js sets it) */
export function setupHelpBubble(open) {
  const el = $('#helpBubble');
  if (!el) return;
  if (open) onOpen = open;
  makeDraggable(el);
  // keyboard (Enter, Space) and a click with no pointer before it; a pointer tap was handled on pointerup
  el.addEventListener('click', () => { if (Date.now() >= ignoreClickUntil) onOpen(); });
  const watch = new MutationObserver(syncHelpBubble);
  [['#viewApp', ['hidden']], ['#appLoader', ['hidden']], ['#busyOverlay', ['hidden']], ['#recPause', ['hidden']], ['#evaluatingOverlay', ['class']],
    ['#recFloat', ['hidden', 'style']], ['#evDock', ['hidden', 'class', 'style']], ['#writeQueueNote', ['hidden']]]
    .forEach(([sel, attrs]) => { const t = $(sel); if (t) watch.observe(t, { attributes: true, attributeFilter: attrs }); });
  window.addEventListener('resize', () => { if (!el.hidden && !el.classList.contains('dragging')) restore(el); });   // saved place, also when the keyboard closes
  syncHelpBubble();
}
