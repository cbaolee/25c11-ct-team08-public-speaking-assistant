import { api, readJson } from '../api.js';
import { sh } from '../data.js';
import { HELP_ACTIONS } from '../help_actions.js';
import { T } from '../i18n.js';
import { localCache } from '../local_cache.js';
import { go } from '../nav.js';
import { invalidate } from '../schedule/schedule_data.js';
import { createEvent, toServerPayload } from '../schedule/schedule_api.js';
import { renderTodayPanel } from './schedule.js';
import { CONFIG, S } from '../state.js';
import { closeModal, openModal, toast } from '../ui.js';
import { $, IC, esc, minus } from '../utils.js';
import { dayLabel, upcomingItems } from '../weekly_model.js';

/* ---------- Weekly Card (Home › Your progress) and Past reports ----------
   The server builds one report per week (ADR-023, cron on Monday); this file only reads it:
   GET /api/weekly-reports/latest for the card, GET /api/weekly-reports?before= for Past reports.
   Numbers come from stats, the sentences from narrative, the suggested sessions from plan.
   Practice buttons run the same actions as the Help Assistant's Nav Chips (help_actions.js).
   Add to Schedule creates the plan's sessions that are still ahead (POST /api/schedule/events). */

const ADDED_KEY = id => 'psa.weekly.added.v1.' + id;   // weeks whose plan was added, per user
const PLAN_COLOR = 'lime';

function periodLine(r) {
  if (r.basis === 'last_week') return T('weekly.periodWeek', { from: dayLabel(r.week_start), to: dayLabel(r.week_end) });
  return T(r.stats.sessions === 1 ? 'weekly.periodRecentOne' : 'weekly.periodRecent', { n: r.stats.sessions, to: dayLabel(r.week_end) });
}
function changePill(change) {
  if (change == null) return '';
  if (Math.abs(change) < 0.5) return '<span class="pill">' + IC.flat + esc(T('weekly.flat')) + '</span>';
  const up = change > 0, d = (up ? '+' : '') + change.toFixed(1);
  return '<span class="pill ' + (up ? 'ok' : 'warn') + '">' + (up ? IC.up : IC.down) + esc(T('weekly.change', { d: minus(d) })) + '</span>';
}
function addedWeeks() {
  try { return JSON.parse(localStorage.getItem(ADDED_KEY(S.user && S.user.id)) || '[]'); } catch (_) { return []; }
}
function markAdded(week) {
  try { localStorage.setItem(ADDED_KEY(S.user && S.user.id), JSON.stringify(addedWeeks().concat(week).slice(-CONFIG.WEEKLY.keepWeeks))); } catch (_) { /* storage blocked: the button just comes back */ }
}

/* Score Bars: one bar chart of the 4 components, 0–100. The bar is this report's average, the
   dark tick is the last report's average (a bar with a previous-period marker, no colour bands). */
const BAR_PARTS = [['accuracy', 'report.pA'], ['fluency', 'report.pF'], ['pronunciation', 'report.pP'], ['semantic', 'report.pS']];
export function scoreBarsHtml(st) {
  const scores = st.scores || {}, change = st.change || {};
  const rows = BAR_PARTS.filter(([k]) => scores[k] != null);
  if (!rows.length) return '';
  const hasPrev = rows.some(([k]) => change[k] != null);
  let h = '<h4 class="wk-sub">' + esc(T('weekly.barsTitle')) + '</h4><ul class="wk-bars">';
  rows.forEach(([k, label]) => {
    const v = scores[k], d = change[k], prev = d == null ? null : v - d;
    const pct = n => Math.max(0, Math.min(100, n)).toFixed(1) + '%';
    const delta = d == null || Math.abs(d) < 0.5 ? '' : '<span class="wk-bar-d ' + (d > 0 ? 'up' : 'down') + '">' + (d > 0 ? '+' : '−') + sh(Math.abs(d)) + '</span>';
    const aria = T(label) + ': ' + sh(v) + (prev == null ? '' : ', ' + T('weekly.barsPrevAria', { v: sh(prev) }));
    h += '<li aria-label="' + esc(aria) + '"><span class="wk-bar-l">' + esc(T(label)) + '</span>' +
      '<span class="wk-bar-t" aria-hidden="true"><span class="wk-bar-f" style="width:' + pct(v) + '"></span>' +
      (prev == null ? '' : '<span class="wk-bar-p" style="left:' + pct(prev) + '"></span>') + '</span>' +
      '<span class="wk-bar-v num">' + sh(v) + delta + '</span></li>';
  });
  h += '</ul>';
  if (hasPrev) h += '<p class="note wk-bars-key"><span class="wk-key-f" aria-hidden="true"></span>' + esc(T('weekly.barsNow')) + '<span class="wk-key-p" aria-hidden="true"></span>' + esc(T('weekly.barsPrev')) + '</p>';
  return h;
}

/* The card's inner HTML for one report. opts.past: inside Past reports (no plan, no "Past reports" link).
   Used by the Guide too, with sample data, so it must not read S. */
export function weeklyCardHtml(r, opts) {
  const o = opts || {}, st = r.stats || {}, text = r.narrative || {}, score = (st.scores || {}).overall;
  let h = '';
  if (!o.past) h += '<div class="row between wk-head"><h3 id="weeklyH">' + esc(T('weekly.title')) + '</h3><button class="linkbtn" type="button" data-wk-past>' + esc(T('weekly.past')) + '</button></div>';
  if (!o.past) h += '<p class="note wk-period">' + esc(periodLine(r)) + '</p>';   // Past reports show it in the row
  h += '<div class="wk-score"><b class="num">' + (score == null ? '–' : sh(score)) + '</b><span class="mute">' + esc(T('weekly.average')) + '</span>' + changePill((st.change || {}).overall) + '</div>';
  if (text.summary) h += '<p class="wk-summary">' + esc(text.summary) + '</p>';
  h += scoreBarsHtml(st);
  if (text.went_well) h += '<p class="wk-line wk-good"><span aria-hidden="true">✓</span><span><b>' + esc(T('weekly.wentWell')) + '</b> ' + esc(text.went_well) + '</span></p>';
  if (text.needs_work) h += '<p class="wk-line wk-work"><span aria-hidden="true">!</span><span><b>' + esc(T('weekly.needsWork')) + '</b> ' + esc(text.needs_work) + '</span></p>';
  const actions = Object.fromEntries((st.practice_next || []).map(x => [x.id, x.action]));
  const next = (text.practice_next || []).filter(x => x && x.text);
  if (next.length) {
    h += '<h4 class="wk-sub">' + esc(T('weekly.practiceNext')) + '</h4><ul class="wk-next">';
    next.forEach(x => {
      const act = HELP_ACTIONS[actions[x.id]];
      h += '<li><span>' + esc(x.text) + '</span>' + (act ? '<button class="btn btn-sm" type="button" data-wk-act="' + esc(actions[x.id]) + '">' + esc(T(act.label)) + '</button>' : '') + '</li>';
    });
    h += '</ul>';
  }
  if (!o.past && r.plan) h += planHtml(r, o);
  return h;
}
function planHtml(r, o) {
  const plan = r.plan, now = o.now == null ? Date.now() : o.now, ahead = upcomingItems(plan, now);
  const items = plan.items || [];
  let h = '<h4 class="wk-sub">' + esc(T('weekly.planTitle')) + '</h4>';
  if (!items.length) return h + '<p class="note">' + esc(T('weekly.planNone')) + '</p>';
  const first = items[0];
  h += '<p class="note">' + esc(T('weekly.planLine', { n: items.length, time: first.time, len: first.duration_min })) + '</p><ul class="wk-plan">';
  items.forEach(item => {
    const past = !ahead.includes(item);
    h += '<li class="' + (past ? 'wk-past' : '') + '">' + esc(dayLabel(item.date, true)) + '</li>';
  });
  h += '</ul>';
  if (o.static) return h + '<button class="btn btn-primary btn-sm wk-add" type="button">' + esc(T('weekly.add')) + '</button>';
  const added = (o.added || []).includes(r.week_start);
  if (added) return h + '<p class="note wk-added">' + esc(T('weekly.added')) + '</p>';
  if (!ahead.length) return h + '<p class="note">' + esc(T('weekly.planOver')) + '</p>';
  return h + '<button class="btn btn-primary btn-sm wk-add" type="button" id="weeklyAdd">' + esc(T('weekly.add')) + '</button>';
}

/* ---- Weekly Card on Home ---- */
/* home.js sets the function that draws Score over time and Practice minutes into the empty card.
   Kept on the hoisted function, not in a let: home.js calls this while the import cycle is still loading. */
export function setEmptyCharts(fn) { setEmptyCharts.draw = fn; }
/* Whether the card shows the two progress charts (loaded, no report and no load error). */
export function weeklyShowsCharts() { const w = S.weekly; return !!(w && w.loaded && !w.report && !w.failed); }
export function applyWeekly(report) { S.weekly = { loaded: true, report: report || null, failed: false }; }
export function loadWeekly() {
  const user = S.user;
  return api('/api/weekly-reports/latest').then(readJson).then(({ ok, j }) => {
    if (S.user !== user) return;
    if (!ok) { S.weekly = Object.assign({}, S.weekly, { loaded: true, failed: !(S.weekly && S.weekly.report) }); renderWeeklyCard(); return; }
    applyWeekly(j && j.report);
    localCache.savePart(user && user.id, 'weekly', S.weekly.report);
    renderWeeklyCard();
  }).catch(() => { if (S.user === user) { S.weekly = Object.assign({}, S.weekly, { loaded: true, failed: !(S.weekly && S.weekly.report) }); renderWeeklyCard(); } });
}
export function renderWeeklyCard() {
  const card = $('#weeklyCard');
  if (!card) return;
  const w = S.weekly;
  card.classList.toggle('wk-empty', !!(w && w.loaded && !w.report));
  if (!w || !w.loaded) { card.innerHTML = '<h3>' + esc(T('weekly.title')) + '</h3><div class="skel" style="height:14px;width:60%;margin:10px 0"></div><div class="skel" style="height:44px;width:40%"></div>'; return; }
  if (!w.report) {
    let h = '<h3 id="weeklyH">' + esc(T('weekly.title')) + '</h3><p class="note">' + esc(T(w.failed ? 'weekly.loadErr' : 'weekly.empty')) + '</p>';
    // No report yet: show Score over time and Practice minutes here until the first report arrives
    if (!w.failed) h += '<div class="chart-grid wk-empty-charts">' +
      '<div class="chartbox"><h3>' + esc(T('home.cScore')) + '</h3><p class="cap" id="wkCapScore"></p><div class="chart" id="wkChScore"></div></div>' +
      '<div class="chartbox"><h3>' + esc(T('home.cActivity')) + '</h3><p class="cap" id="wkCapActivity"></p><div class="chart" id="wkChActivity"></div></div></div>';
    card.innerHTML = h;
    if (!w.failed && setEmptyCharts.draw) setEmptyCharts.draw();
    return;
  }
  card.innerHTML = weeklyCardHtml(w.report, { added: addedWeeks() });
}

/* Add to Schedule: one practice event per plan session still ahead, in the plan's time zone. */
async function addPlan(button) {
  const r = S.weekly && S.weekly.report, user = S.user;
  if (!r || !r.plan) return;
  const items = upcomingItems(r.plan, Date.now());
  if (!items.length) { renderWeeklyCard(); return; }
  button.disabled = true;
  let added = 0, firstError = null;
  for (const item of items) {
    const input = { date: item.date, time: item.time, all_day: false, duration_min: item.duration_min, category: item.category || 'any', color: PLAN_COLOR,
      script: { kind: 'free' }, note: item.note || '', recurrence: { kind: 'none', days: [], end: { kind: 'never' } } };
    const result = await createEvent(toServerPayload(input, r.plan.timezone));
    if (S.user !== user) return;
    if (result.ok) added++; else if (!firstError) firstError = result.code;
  }
  invalidate(); renderTodayPanel();
  if (added) { markAdded(r.week_start); toast(T(added === 1 ? 'weekly.addedOne' : 'weekly.addedMany', { n: added })); }
  if (firstError) toast(T(firstError === 'schedule_limit' ? 'weekly.addLimit' : 'weekly.addErr'), true);
  renderWeeklyCard();
}

/* ---- Past reports ---- */
let pastNext = null, pastBusy = false;
function pastItem(r) {
  return '<details class="wk-past-item"><summary><span>' + esc(periodLine(r)) + '</span><b class="num">' + ((r.stats.scores || {}).overall == null ? '–' : sh(r.stats.scores.overall)) + '</b></summary><div class="wk-past-body">' + weeklyCardHtml(r, { past: true }) + '</div></details>';
}
function loadPast(first) {
  if (pastBusy) return Promise.resolve();
  pastBusy = true;
  const list = $('#pastReportsList'), more = $('#pastReportsMore'), user = S.user;
  more.hidden = true;
  if (first) { list.innerHTML = '<div class="skel" style="height:44px;margin-bottom:8px"></div><div class="skel" style="height:44px"></div>'; pastNext = null; }
  // the latest report is on the card already: the list starts with the week before it
  const latest = S.weekly && S.weekly.report, before = first ? latest && latest.week_start : pastNext;
  const url = '/api/weekly-reports' + (before ? '?before=' + encodeURIComponent(before) : '');
  return api(url).then(readJson).then(({ ok, j }) => {
    if (S.user !== user) return;
    if (!ok) { if (first) list.innerHTML = '<p class="note">' + esc(T('weekly.loadErr')) + '</p>'; else toast(T('weekly.loadErr'), true); return; }
    const reports = j.reports || [];
    if (first) list.innerHTML = reports.length ? '' : '<p class="note">' + esc(T('weekly.pastNone')) + '</p>';
    list.insertAdjacentHTML('beforeend', reports.map(pastItem).join(''));
    pastNext = j.next_before; more.hidden = !pastNext;
  }).catch(() => { if (first) list.innerHTML = '<p class="note">' + esc(T('weekly.loadErr')) + '</p>'; })
    .finally(() => { pastBusy = false; });
}
export function openPastReports() {
  openModal('pastReports', { focus: '[data-close]' });
  return loadPast(true);
}

/* ---- Weekly link (?weekly=<Monday>, from the Weekly Report Email): open that report ---- */
export async function openWeeklyLink(week) {
  go('home', { scrollTo: 'weeklyCard' });
  const latest = S.weekly && S.weekly.report;
  if (latest && latest.week_start === week) return;
  const res = await api('/api/weekly-reports/' + encodeURIComponent(week)).then(readJson).catch(() => null);
  if (!res || !res.ok) { toast(T('weekly.linkGone')); return; }
  showOneReport(res.j.report);
}
function showOneReport(r) {
  openModal('pastReports', { focus: '[data-close]' });
  $('#pastReportsMore').hidden = true;
  $('#pastReportsList').innerHTML = pastItem(r).replace('<details class="wk-past-item">', '<details class="wk-past-item" open>');
  pastNext = null;
}

/* ---- the browser's time zone, kept in the profile so the server knows the user's week ---- */
export function syncTimezone(profile) {
  let zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) { return; }
  if (!zone || !profile || (profile.preferences || {}).timezone === zone) return;
  api('/api/profile', { method: 'PATCH', json: { preferences: { timezone: zone } } }).catch(() => {});
}

export function setupWeekly() {
  document.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('[data-wk-act], [data-wk-past], #weeklyAdd, #pastReportsMore');
    if (!t) return;
    if (t.id === 'weeklyAdd') { addPlan(t); return; }
    if (t.id === 'pastReportsMore') { loadPast(false); return; }
    if (t.hasAttribute('data-wk-past')) { openPastReports(); return; }
    const act = HELP_ACTIONS[t.getAttribute('data-wk-act')];
    if (!act) return;
    if (S.modal.includes('pastReports')) closeModal('pastReports', false);
    act.run();
  });
}
