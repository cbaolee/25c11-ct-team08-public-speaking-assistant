/* Page scrollbar that takes the colour of what is right beside it: at each height, the track has the
   colour of the box, frame or background just left of it (ivory sheet, dark band, panel...). The colours
   are read from the page after every scroll, resize or screen change, and given to base.css as
   --sb-track (a gradient) and --sb-thumb. While a window is open base.css keeps its own dimmed colours. */
const STEP_PX = 6;                      // height between two colour samples
const LIGHT_THUMB = ['rgba(27, 36, 51, .32)', 'rgba(27, 36, 51, .5)'], DARK_THUMB = ['rgba(255, 255, 255, .28)', 'rgba(255, 255, 255, .42)'];   // [normal, hover]

/* the colour painted at an element: its own background, else the first parent that has one */
function paintAt(el) {
  for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
    const c = getComputedStyle(e).backgroundColor;
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) continue;
    const [r, g, b, a = 1] = m[1].split(',').map(Number);
    if (a > 0.5) return [r, g, b];
  }
  return null;
}
/* the page element at a point, under the floating buttons (Help Bubble, Rec Float, Eval Dock): they move
   without a new tint, so their colour must not be painted into the track */
const FLOATING = '.help-bubble, .rec-float, .ev-dock';
const pageAt = (x, y) => document.elementsFromPoint(x, y).find(e => !e.closest(FLOATING)) || null;
const css = c => 'rgb(' + c.join(',') + ')';
const isLight = c => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) > 150;

function tint() {
  const root = document.documentElement;
  if (!document.body.classList.contains('app-view')) { root.style.removeProperty('--sb-track'); return; }
  const hh = parseFloat(getComputedStyle(root).getPropertyValue('--hh')) || 76;
  const x = root.clientWidth - 2, h = innerHeight, base = paintAt(document.body) || [11, 16, 32];
  const stops = [];
  let last = null, start = 0;
  for (let y = hh; y < h; y += STEP_PX) {
    const c = paintAt(pageAt(x, Math.min(y + STEP_PX / 2, h - 1))) || base;
    const key = css(c);
    if (!last) { last = c; start = y; continue; }
    if (key !== css(last)) { stops.push([last, start, y]); last = c; start = y; }
  }
  if (last) stops.push([last, start, h]);
  const parts = ['var(--sheet) 0', 'var(--sheet) ' + hh + 'px'];
  stops.forEach(([c, a, b]) => parts.push(css(c) + ' ' + a + 'px', css(c) + ' ' + b + 'px'));
  root.style.setProperty('--sb-track', 'linear-gradient(to bottom, ' + parts.join(', ') + ')');
  // the thumb stands out from the colour at its middle
  const thumbY = hh + (h - hh) * (scrollY + h / 2) / Math.max(1, root.scrollHeight);
  const under = (stops.find(([, a, b]) => thumbY >= a && thumbY < b) || [base])[0];
  const [thumb, hover] = isLight(under) ? LIGHT_THUMB : DARK_THUMB;
  root.style.setProperty('--sb-thumb', thumb); root.style.setProperty('--sb-thumb-hover', hover);
}

let queued = false;
function queue() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; tint(); }); }
addEventListener('scroll', queue, { passive: true });
addEventListener('resize', queue);
new MutationObserver(queue).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class', 'hidden'] });
if (document.fonts) document.fonts.ready.then(queue);
queue();
