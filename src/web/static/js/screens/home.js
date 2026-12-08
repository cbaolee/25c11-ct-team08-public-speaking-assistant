import { adviceList, progressDelta, sh } from '../data.js';
import { heroCta } from '../home_stats.js';
import { T } from '../i18n.js';
import { renderTodayPanel } from './schedule.js';
import { renderHistory } from '../screens/history.js';
import { renderReportCard } from './report_card.js';
import { RENDER, S } from '../state.js';
import { $, IC, esc, fmtDayLong, minus, scored } from '../utils.js';


/* ---------- Home ---------- */
export function deltaPill(pd, signed) {
  if (pd.d == null) return '<p class="note">' + esc(T('home.deltaNeed', { n: pd.n })) + '</p>';
  const d = pd.d;
  if (Math.abs(d) < 0.5) return '<span class="pill">' + IC.flat + esc(T('home.deltaFlat')) + '</span>';
  if (d > 0) return '<span class="pill ok">' + IC.up + esc(signed === false ? T('report.deltaUp', { d: d.toFixed(1) }) : T('home.deltaUp', { d: '+' + d.toFixed(1) })) + '</span>';
  return '<span class="pill warn">' + IC.down + esc(signed === false ? T('report.deltaDown', { d: minus(d.toFixed(1)) }) : T('home.deltaDown', { d: minus(d.toFixed(1)) })) + '</span>';
}
/* Hero: the first full screen of Home. One greeting, one summary line, one main action that
   depends on the latest result, and a hint to scroll down to progress and history.
   (A baseline is always there: the Baseline Gate asks for it right after log in.) */
function renderGreeting(name) {
  const h = new Date().getHours();
  const key = h < 12 ? 'home.greetMorning' : h < 18 ? 'home.greetAfternoon' : 'home.greetEvening';
  const marker = '\u0000', parts = T(key, { name: marker }).split(marker), el = $('#homeH');
  if (parts.length === 2) {
    el.innerHTML = '<span class="hero-greet">' + esc(parts[0].trimEnd()) + '</span><span class="hero-name">' + esc(name) + esc(parts[1]) + '</span>';
  } else {
    el.textContent = T(key, { name });
  }
}
function renderHero(ss) {
  renderGreeting(S.user.name);
  const script = '<button class="btn btn-lg" type="button" data-go="scriptStudio">' + esc(T('home.ctaScript')) + '</button>';
  if (!ss.length) {
    $('#homeSummary').textContent = T('home.summaryNew');
    $('#homeCta').innerHTML = '<button class="btn btn-primary btn-lg" type="button" data-go="practice">' + esc(T('home.ctaFirst')) + '</button>' + script;
    $('#homeMoreText').textContent = T('home.moreNew');
    return;
  }
  const last = ss[ss.length - 1], weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  const week = S.sessions.filter(s => s.ts >= weekAgo).length, score = sh(last.sc.overall);
  $('#homeSummary').textContent = T(week === 0 ? 'home.summaryIdle' : week === 1 ? 'home.summaryWeekOne' : 'home.summaryWeek', { n: week, score });
  const cta = heroCta(adviceList(last.sc, 1, 101)[0]);
  $('#homeCta').innerHTML = '<button class="btn btn-primary btn-lg" type="button" data-go="practice">' + esc(T(cta.key, cta.vars)) + '</button>' + script;
  $('#homeMoreText').textContent = T('home.more');
}
/* Lights off while scrolling down to the progress section: 0 at the top of Home, 1 after
   about half of the hero has scrolled away. CSS reads --hero-p (see .hero-glow). */
function syncHeroLight() {
  const hero = document.getElementById('homeHero');
  if (!hero || S.screen !== 'home') return;
  // short pages (no history yet) still reach "lights off" at the very bottom
  const room = document.documentElement.scrollHeight - window.innerHeight;
  const span = Math.max(1, Math.min(hero.offsetHeight * 0.55, room));
  const p = Math.min(1, Math.max(0, window.scrollY / span));
  hero.style.setProperty('--hero-p', p.toFixed(3));
}
window.addEventListener('scroll', syncHeroLight, { passive: true });   // one style write per event, cheap
/* Coming back to Home: start from "lights off" and play the "lights on" motion (same as scrolling up) */
export function heroLightsOn() {
  const hero = document.getElementById('homeHero');
  if (!hero) return;
  hero.classList.remove('hero-anim');
  hero.classList.add('hero-off');
  void hero.offsetWidth;   // apply "off" first, without a transition
  hero.classList.add('hero-anim');
  hero.classList.remove('hero-off');
  clearTimeout(hero._animT);
  hero._animT = setTimeout(() => hero.classList.remove('hero-anim'), 1300);
}
/* "Scroll for more": smooth unless the user asked for less motion */
export function scrollHomeDown() {
  const target = $('#homeData').hidden ? $('#homeEmpty') : $('#homeData');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const top = target.getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 64) - 16;
  window.scrollTo({ top: Math.max(0, top), behavior: calm ? 'auto' : 'smooth' });
}
RENDER.home = function () {
  const ss = scored();
  renderHero(ss);
  renderTodayPanel();
  syncHeroLight();
  const empty = !ss.length;
  $('#homeEmpty').hidden = !empty; $('#homeData').hidden = empty;
  if (empty) { $('#homeEmpty').textContent = T('home.later'); return; }
  renderReportCard();
  const last = ss[ss.length - 1], pd = progressDelta(S.sessions);
  $('#latestPanel').innerHTML = '<h3>' + esc(T('home.latestTitle')) + '</h3><div class="bigscore"><b class="num">' + sh(last.sc.overall) + '</b><span class="mute">' + esc(T('report.outOf')) + '</span></div><div style="margin-top:10px">' + deltaPill(pd) + '</div><p class="note" style="margin-top:10px">' + esc(fmtDayLong(last.ts) + ' · ' + last.title) + '</p><div class="row" style="margin-top:14px"><button class="btn" type="button" data-open="' + last.id + '">' + esc(T('home.openReport')) + '</button></div>';

  renderHistory();
};
