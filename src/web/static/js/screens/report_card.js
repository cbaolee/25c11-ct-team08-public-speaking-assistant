import { api, readJson } from '../api.js';
import { sh } from '../data.js';
import { T } from '../i18n.js';
import { localCache } from '../local_cache.js';
import { openConfirmDialog } from '../modals/confirm.js';
import { go } from '../nav.js';
import { invalidate } from '../schedule/schedule_data.js';
import { createEvent, toServerPayload } from '../schedule/schedule_api.js';
import { renderTodayPanel } from './schedule.js';
import { CONFIG, S } from '../state.js';
import { toast } from '../ui.js';
import { $, IC, esc, minus } from '../utils.js';
import { dayLabel, markNumbers, monthLabel, practiceKeys, trendFromSessions, trendSvg, upcomingItems } from '../report_model.js';

/* ---------- Report Card (Home › Your progress) and History › Weekly report / Monthly report ----------
   The server builds the reports (ADR-023 weekly, ADR-025 monthly and overview); this file only reads them:
   GET /api/weekly-reports/latest, /api/monthly-reports/latest and /api/overview-report for the card,
   GET /api/weekly-reports?before= and /api/monthly-reports?before= for History.
   Numbers come from stats, the sentences from narrative, the suggested sessions from plan.
   Practice next is drawn as short keys from stats (practiceKeys), not from the narrative.
   Add to Schedule creates the plan's sessions that are still ahead (POST /api/schedule/events). */

export const REPORT_KINDS = ['weekly', 'monthly', 'overview'];
const LATEST_URL = { weekly: '/api/weekly-reports/latest', monthly: '/api/monthly-reports/latest', overview: '/api/overview-report' };
const LIST_URL = { weekly: '/api/weekly-reports', monthly: '/api/monthly-reports' };
const KIND_KEY = 'psa.report.kind.v1';   // the Report Card's last choice
const ADDED_KEY = id => 'psa.weekly.added.v1.' + id;   // reports whose plan was added, per user
const PLAN_COLOR = 'lime';
const AXES = ['overall', 'accuracy', 'fluency', 'pronunciation', 'semantic'];
const AXIS_LABEL = { overall: 'reportCard.overall', accuracy: 'report.pA', fluency: 'report.pF', pronunciation: 'report.pP', semantic: 'report.pS' };

const startOf = r => r.week_start || r.period_start;
const addedKey = (kind, r) => (kind === 'weekly' ? '' : kind + ':') + startOf(r);
function periodLine(r, kind) {
  if (kind === 'monthly') return T('reportCard.periodMonth', { month: monthLabel(r.period_start) });
  if (kind === 'overview') return T('reportCard.periodAll', { from: dayLabel(r.period_start), to: dayLabel(r.period_end) });
  if (r.basis === 'last_week') return T('weekly.periodWeek', { from: dayLabel(r.week_start), to: dayLabel(r.week_end) });
  return T(r.stats.sessions === 1 ? 'weekly.periodRecentOne' : 'weekly.periodRecent', { n: r.stats.sessions, to: dayLabel(r.week_end) });
}
function changePill(change) {
  if (change == null) return '';
  if (Math.abs(change) < 0.5) return '<span class="pill">' + IC.flat + esc(T('weekly.flat')) + '</span>';
  const up = change > 0, d = (up ? '+' : '') + change.toFixed(1);
  return '<span class="pill ' + (up ? 'ok' : 'warn') + '">' + (up ? IC.up : IC.down) + esc(T('weekly.change', { d: minus(d) })) + '</span>';
}
function addedReports() {
  try { return JSON.parse(localStorage.getItem(ADDED_KEY(S.user && S.user.id)) || '[]'); } catch (_) { return []; }
}
function markAdded(key) {
  try { localStorage.setItem(ADDED_KEY(S.user && S.user.id), JSON.stringify(addedReports().concat(key).slice(-CONFIG.WEEKLY.keepWeeks * 2))); } catch (_) { /* storage blocked: the button just comes back */ }
}

/* Score Bars: 4 columns A / F / C / M, 0–100, the average on top, a key line below. */
const BAR_PARTS = [['accuracy', 'A', 'report.pA'], ['fluency', 'F', 'report.pF'], ['pronunciation', 'C', 'report.pP'], ['semantic', 'M', 'report.pS']];
export function scoreBarsHtml(st) {
  const scores = st.scores || {}, change = st.change || {};
  const cols = BAR_PARTS.filter(([k]) => scores[k] != null);
  if (!cols.length) return '';
  let h = '<div class="rc-bars"><h4 class="wk-sub">' + esc(T('weekly.barsTitle')) + '</h4><div class="rc-cols">';
  cols.forEach(([k, letter, label]) => {
    const v = scores[k], d = change[k];
    const aria = T(label) + ': ' + sh(v) + (d == null || Math.abs(d) < 0.5 ? '' : ', ' + T('weekly.change', { d: minus((d > 0 ? '+' : '') + d.toFixed(1)) }));
    h += '<div class="rc-col" aria-label="' + esc(aria) + '"><span class="rc-col-v num">' + sh(v) + '</span>' +
      '<span class="rc-col-t" aria-hidden="true"><span class="rc-col-f" style="height:' + Math.max(0, Math.min(100, v)).toFixed(1) + '%"></span></span>' +
      '<span class="rc-col-l" aria-hidden="true">' + letter + '</span></div>';
  });
  h += '</div><p class="note rc-key">' + cols.map(([, letter, label]) => esc(letter + ' = ' + T(label))).join(' · ') + '</p></div>';
  return h;
}

/* Trend Chart: overall score per day. On a PC the buttons switch it to one part. */
function trendHtml(st, axis, fallback) {
  const points = st.trend || fallback || [];
  if (!points.length) return '';
  const key = AXES.includes(axis) ? axis : 'overall', name = T(AXIS_LABEL[key]);
  // PC only: a small dropdown next to the title picks the score the chart draws (hidden on a phone)
  const pick = '<select class="rc-axis-pick" data-rc-axis-pick aria-label="' + esc(T('reportCard.axisPick')) + '">' +
    AXES.map(a => '<option value="' + a + '"' + (a === key ? ' selected' : '') + '>' + esc(T(AXIS_LABEL[a])) + '</option>').join('') + '</select>';
  return '<div class="rc-trend"><div class="rc-trend-h"><h4 class="wk-sub">' + esc(T('reportCard.trendTitle')) + '</h4>' + pick + '</div>' +
    trendSvg(points, key, { x: esc(T('reportCard.axisDay')), y: esc(name), aria: esc(T('reportCard.trendAria', { name })) }) + '</div>';
}

/* The inner HTML of one report. opts.past: inside History (no plan). opts.static: the Guide (no S).
   opts.axis: the score the Trend Chart draws. */
export function reportCardHtml(r, kind, opts) {
  const o = opts || {}, st = r.stats || {}, text = r.narrative || {}, score = (st.scores || {}).overall;
  let h = '';
  if (!o.past) h += '<p class="note wk-period">' + esc(periodLine(r, kind)) + '</p>';   // History shows it in the row
  h += '<div class="wk-score"><b class="num">' + (score == null ? '–' : sh(score)) + '</b><span class="mute">' + esc(T('weekly.average')) + '</span>' + changePill((st.change || {}).overall) + '</div>';
  if (text.summary) h += '<p class="wk-summary">' + markNumbers(text.summary, esc) + '</p>';
  const charts = trendHtml(st, o.axis, o.trend) + scoreBarsHtml(st);
  if (charts) h += '<div class="rc-charts">' + charts + '</div>';
  if (text.went_well) h += '<p class="wk-line wk-good"><span aria-hidden="true">★</span><span><b>' + esc(T('weekly.wentWell')) + '</b> ' + esc(text.went_well) + '</span></p>';
  if (text.needs_work) h += '<p class="wk-line wk-work"><span aria-hidden="true">❗</span><span><b>' + esc(T('weekly.needsWork')) + '</b> ' + esc(text.needs_work) + '</span></p>';
  let foot = '';
  const keys = practiceKeys(st, CONFIG.PART_GOOD_MIN);
  if (keys.length) {
    foot += '<div class="rc-next"><h4 class="wk-sub">' + esc(T('weekly.practiceNext')) + '</h4><ul class="rc-keys">';
    keys.forEach(k => {
      foot += '<li><span class="rc-key-l">' + esc(k.label) + '</span>' + (k.words || []).map(w => '<span class="rc-word">' + esc(w) + '</span>').join('') +
        (k.value ? '<span class="rc-key-v num">' + esc(k.value) + '</span>' : '') + '</li>';
    });
    foot += '</ul></div>';
  }
  if (r.plan) foot += planHtml(r, kind, o);
  if (foot) h += '<div class="rc-foot">' + foot + '</div>';
  return h;
}
function planHtml(r, kind, o) {
  const plan = r.plan, now = o.now == null ? Date.now() : o.now, ahead = upcomingItems(plan, now);
  const items = plan.items || [];
  let h = '<div class="rc-plan"><h4 class="wk-sub">' + esc(T('reportCard.planTitle')) + '</h4>';
  if (!items.length) return h + '<p class="note">' + esc(T('weekly.planNone')) + '</p></div>';
  const first = items[0];
  h += '<p class="note">' + esc(T('weekly.planLine', { n: items.length, time: first.time, len: first.duration_min })) + '</p><ul class="wk-plan">';
  items.forEach(item => {
    const past = !ahead.includes(item);
    h += '<li class="' + (past ? 'wk-past' : '') + '">' + esc(dayLabel(item.date, true)) + '</li>';
  });
  h += '</ul>';
  if (o.past) return h + '</div>';
  if (o.static) return h + '<button class="btn btn-primary btn-sm wk-add" type="button">' + esc(T('weekly.add')) + '</button></div>';
  if ((o.added || []).includes(addedKey(kind, r))) return h + '<p class="note wk-added">' + esc(T('weekly.added')) + '</p></div>';
  if (!ahead.length) return h + '<p class="note">' + esc(T('weekly.planOver')) + '</p></div>';
  return h + '<button class="btn btn-primary btn-sm wk-add" type="button" id="reportAdd">' + esc(T('weekly.add')) + '</button></div>';
}

/* ---- Report Card on Home ---- */
function freshReports() {
  let kind = 'weekly';
  try { kind = localStorage.getItem(KIND_KEY) || 'weekly'; } catch (_) { /* storage blocked */ }
  return { kind: REPORT_KINDS.includes(kind) ? kind : 'weekly', axis: 'overall', weekly: null, monthly: null, overview: null };
}
function reports() { if (!S.reports) S.reports = freshReports(); return S.reports; }
/* The cached Weekly Report (Local Cache part "weekly"), drawn before the server answers */
export function applyWeekly(report) { reports().weekly = { loaded: true, report: report || null, failed: false }; }
export function resetReports() { S.reports = null; }
function loadKind(kind) {
  const user = S.user, all = reports();
  const fail = () => { if (S.user !== user) return; const old = all[kind]; all[kind] = { loaded: true, report: old && old.report, failed: !(old && old.report) }; renderReportCard(); };
  return api(LATEST_URL[kind]).then(readJson).then(({ ok, j }) => {
    if (S.user !== user) return;
    if (!ok) { fail(); return; }
    all[kind] = { loaded: true, report: (j && j.report) || null, failed: false };
    if (kind === 'weekly') localCache.savePart(user && user.id, 'weekly', all.weekly.report);
    renderReportCard();
  }).catch(fail);
}
/* After log in: all three, so switching the dropdown is instant */
export function loadReports() { return Promise.all(REPORT_KINDS.map(loadKind)); }
/* A Weekly Report saved before reports had a trend: draw it from the sessions of that week */
function fallbackTrend(r, kind) {
  if ((r.stats || {}).trend || kind !== 'weekly' || !r.week_start) return null;
  return trendFromSessions(S.sessions, r.week_start, r.week_end);
}
/* Switching Weekly / Monthly / Overview: the card grows or shrinks to the new height while the
   new content fades and slides in */
function animateSwitch(draw) {
  const card = $('#reportCard'), body = $('#reportCardBody');
  if (!card || calm()) { draw(); return; }
  const h0 = card.offsetHeight;
  draw();
  const h1 = card.offsetHeight;
  card.style.overflow = 'hidden';
  const grow = card.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: 360, easing: 'cubic-bezier(.65, 0, .35, 1)' });
  grow.onfinish = grow.oncancel = () => { card.style.overflow = ''; };
  body.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 80, easing: 'ease-out', fill: 'backwards' });
}
export function renderReportCard() {
  const body = $('#reportCardBody'), pick = $('#reportKind');
  if (!body) return;
  const all = reports(), kind = all.kind, w = all[kind];
  if (pick && pick.value !== kind) pick.value = kind;
  $('#reportCard').classList.toggle('wk-empty', !!(w && w.loaded && !w.report));
  if (!w || !w.loaded) { body.innerHTML = '<div class="skel" style="height:14px;width:60%;margin:10px 0"></div><div class="skel" style="height:44px;width:40%"></div>'; return; }
  if (!w.report) {
    // No report of this kind yet: one line and a Practice button
    body.innerHTML = '<p class="note">' + esc(T(w.failed ? 'reportCard.loadErr' : 'reportCard.empty.' + kind)) + '</p>' +
      (w.failed ? '' : '<button class="btn btn-primary btn-sm" type="button" data-go="practice">' + esc(T('reportCard.practice')) + '</button>');
    return;
  }
  body.innerHTML = reportCardHtml(w.report, kind, { added: addedReports(), axis: all.axis, trend: fallbackTrend(w.report, kind) });
}

/* Add to Schedule: one practice event per plan session still ahead, in the plan's time zone. */
async function addPlan(button) {
  const all = reports(), kind = all.kind, r = all[kind] && all[kind].report, user = S.user;
  if (!r || !r.plan) return;
  const items = upcomingItems(r.plan, Date.now());
  if (!items.length) { renderReportCard(); return; }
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
  if (added) { markAdded(addedKey(kind, r)); toast(T(added === 1 ? 'weekly.addedOne' : 'weekly.addedMany', { n: added })); }
  if (firstError) toast(T(firstError === 'schedule_limit' ? 'weekly.addLimit' : 'weekly.addErr'), true);
  renderReportCard();
}

/* ---- History: a dropdown picks Evaluate report (the sessions table), Weekly report or Monthly report.
   The report lists page with ?before=; a row opens its report, which slides in from the right inside
   the History panel, with a back button under the title. Delete and Delete all hide reports on the
   server (DELETE /api/weekly-reports[/{week}], /api/monthly-reports[/{month}]). ---- */
const HIST_VIEWS = ['sessions', 'weekly', 'monthly'];
const lists = { weekly: { items: [], next: null, busy: false, loaded: false }, monthly: { items: [], next: null, busy: false, loaded: false } };
let histView = 'sessions', histOpen = null;   // histOpen: { kind, start } of the report shown in History
export const historyView = () => histView;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ICON_DEL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>';
/* Delete button of a History row (the row itself opens): an icon on a phone, a word on a PC (CSS .btn-ict) */
export function deleteButton(delAttr, label) {
  return '<button class="btn btn-danger-ghost btn-sm btn-ict" type="button" ' + delAttr + ' aria-label="' + esc(T('history.delete') + ': ' + label) + '">' + ICON_DEL + '<span class="bt">' + esc(T('history.delete')) + '</span></button>';
}
function reportRow(r, kind) {
  const score = (r.stats.scores || {}).overall, line = periodLine(r, kind), start = esc(startOf(r));
  return '<div class="hist-rep" role="button" tabindex="0" data-start="' + start + '" data-rep-open="' + start + '" aria-label="' + esc(T('history.open') + ': ' + line) + '"><span class="hist-rep-p">' + esc(line) + '</span><b class="num">' + (score == null ? '–' : sh(score)) + '</b>' +
    deleteButton('data-rep-del="' + start + '"', line) + '</div>';
}
function drawList(kind) {
  const st = lists[kind], list = $('#histReportList');
  if (histView !== kind) return;
  list.innerHTML = st.items.length ? st.items.map(r => reportRow(r, kind)).join('') : '<p class="note">' + esc(T('reportCard.pastNone.' + kind)) + '</p>';
  $('#histReportMore').hidden = !st.next;
}
function loadList(kind, first) {
  const st = lists[kind], user = S.user;
  if (st.busy) return Promise.resolve();
  st.busy = true;
  if (first) { st.items = []; st.next = null; if (histView === kind) { $('#histReportList').innerHTML = '<div class="skel" style="height:44px;margin-bottom:8px"></div><div class="skel" style="height:44px"></div>'; $('#histReportMore').hidden = true; } }
  const url = LIST_URL[kind] + (!first && st.next ? '?before=' + encodeURIComponent(st.next) : '');
  return api(url).then(readJson).then(({ ok, j }) => {
    if (S.user !== user) return;
    if (!ok) { if (first && histView === kind) $('#histReportList').innerHTML = '<p class="note">' + esc(T('reportCard.loadErr')) + '</p>'; else toast(T('reportCard.loadErr'), true); return; }
    st.items = st.items.concat(j.reports || []); st.next = j.next_before; st.loaded = true;
    drawList(kind);
  }).catch(() => { if (first && histView === kind) $('#histReportList').innerHTML = '<p class="note">' + esc(T('reportCard.loadErr')) + '</p>'; })
    .finally(() => { st.busy = false; });
}
/* Show one view of History: the sessions table, or a report list */
export function selectHistoryView(view) {
  if (!HIST_VIEWS.includes(view)) view = 'sessions';
  histView = view;
  const pick = $('#histKind');
  if (pick && pick.value !== view) pick.value = view;
  closeHistoryReport(false);
  $('#histPane-sessions').hidden = view !== 'sessions';
  $('#histSub').hidden = view !== 'sessions';
  $('#histPane-reports').hidden = view === 'sessions';
  if (view === 'sessions') return Promise.resolve();
  if (!lists[view].loaded) return loadList(view, true);
  drawList(view);
  return Promise.resolve();
}
export function resetHistoryTabs() {
  Object.values(lists).forEach(st => { st.items = []; st.next = null; st.loaded = false; });
  selectHistoryView('sessions');
}
/* A report slides in from the right edge of the History panel; Back slides it out again */
function openHistoryReport(kind, r) {
  histOpen = { kind, start: startOf(r) };
  const detail = $('#histDetail'), list = $('#histPane-reports');
  detail.innerHTML = '<p class="hist-detail-p">' + esc(periodLine(r, kind)) + '</p>' + reportCardHtml(r, kind, { past: true, trend: fallbackTrend(r, kind) });
  $('#histBack').hidden = false; $('#histKindWrap').hidden = true; $('#delAll').hidden = true;
  list.hidden = true; detail.hidden = false;
  if (!calm()) detail.animate([{ transform: 'translateX(100%)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 320, easing: 'cubic-bezier(.2, .7, .3, 1)' });
  $('#histBack').focus();
}
export function closeHistoryReport(animate) {
  const detail = $('#histDetail');
  if (!detail || detail.hidden) { histOpen = null; return; }
  const done = () => { detail.hidden = true; detail.innerHTML = ''; $('#histPane-reports').hidden = histView === 'sessions'; $('#histBack').hidden = true; $('#histKindWrap').hidden = false; $('#delAll').hidden = false; };
  histOpen = null;
  if (animate === false || calm()) { done(); return; }
  detail.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateX(100%)', opacity: 0.4 }], { duration: 240, easing: 'ease-in' }).finished.then(done, done);
}
export const historyReportOpen = () => !!histOpen;   // the phone's Back closes it first (back_nav.js)
function deleteReport(kind, start) {
  const user = S.user;
  openConfirmDialog(T('history.delRepT'), T('history.delRepD'), T('history.delete'), () => {
    api(LIST_URL[kind] + '/' + encodeURIComponent(start), { method: 'DELETE' }).then(r => {
      if (S.user !== user) return;
      if (!r.ok && r.status !== 404) { toast(T('history.delErr'), true); return; }
      lists[kind].items = lists[kind].items.filter(x => startOf(x) !== start);
      if (histOpen && histOpen.start === start) closeHistoryReport(false);
      drawList(kind); toast(T('history.deletedRep'));
      const shown = reports()[kind];
      if (shown && shown.report && startOf(shown.report) === start) loadKind(kind);
    }).catch(() => toast(T('history.delErr'), true));
  });
}
/* Delete all of the view that is shown: called by the Delete all button for Weekly / Monthly report */
export function deleteAllReports(kind) {
  const user = S.user;
  openConfirmDialog(T('history.delAllRepT.' + kind), T('history.delAllRepD'), T('history.delAllOk'), () => {
    api(LIST_URL[kind], { method: 'DELETE' }).then(r => {
      if (S.user !== user) return;
      if (!r.ok) { toast(T('history.delErr'), true); return; }
      lists[kind].items = []; lists[kind].next = null;
      closeHistoryReport(false); drawList(kind); loadKind(kind);
      toast(T('history.deletedAllRep'));
    }).catch(() => toast(T('history.delErr'), true));
  });
}

/* ---- Report link (?weekly=<Monday> or ?monthly=<day 1>, from the report emails): open that report in History ---- */
export async function openReportLink(link) {
  const kind = link.kind === 'monthly' ? 'monthly' : 'weekly', url = LIST_URL[kind] + '/' + encodeURIComponent(link.start);
  go('home', { scrollTo: 'histSection' });
  const res = await api(url).then(readJson).catch(() => null);
  if (!res || !res.ok) { toast(T('reportCard.linkGone')); return; }
  await selectHistoryView(kind);
  openHistoryReport(kind, res.j.report);
}

/* ---- the browser's time zone, kept in the profile so the server knows the user's week and month ---- */
export function syncTimezone(profile) {
  let zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) { return; }
  if (!zone || !profile || (profile.preferences || {}).timezone === zone) return;
  api('/api/profile', { method: 'PATCH', json: { preferences: { timezone: zone } } }).catch(() => {});
}

export function setupReports() {
  document.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('[data-rep-open], [data-rep-del], #reportAdd, #histReportMore, #histBack');
    if (!t) return;
    if (t.id === 'reportAdd') { addPlan(t); return; }
    if (t.id === 'histReportMore') { loadList(histView, false); return; }
    if (t.id === 'histBack') { closeHistoryReport(true); $('#histKind').focus(); return; }
    const kind = histView;
    if (kind === 'sessions') return;
    if (t.hasAttribute('data-rep-del')) { deleteReport(kind, t.getAttribute('data-rep-del')); return; }
    const r = lists[kind].items.find(x => startOf(x) === t.getAttribute('data-rep-open'));
    if (r) openHistoryReport(kind, r);
  });
  // Trend dropdown (PC): redraw the card with that score
  document.addEventListener('change', e => {
    if (e.target.matches && e.target.matches('[data-rc-axis-pick]')) { reports().axis = e.target.value; renderReportCard(); }
  });
  // Enter or Space on a History row opens it, like a click
  document.addEventListener('keydown', e => {
    if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.matches || !e.target.matches('.hist-row, .hist-rep')) return;
    e.preventDefault(); e.target.click();
  });
  const pick = $('#reportKind');
  if (pick) pick.addEventListener('change', () => {
    const all = reports();
    all.kind = REPORT_KINDS.includes(pick.value) ? pick.value : 'weekly';
    try { localStorage.setItem(KIND_KEY, all.kind); } catch (_) { /* storage blocked */ }
    animateSwitch(renderReportCard);
  });
  const view = $('#histKind');
  if (view) view.addEventListener('change', () => {
    const panel = $('#histSection');
    if (calm()) { selectHistoryView(view.value); return; }
    const h0 = panel.offsetHeight;
    selectHistoryView(view.value);
    const h1 = panel.offsetHeight;
    panel.style.overflow = 'hidden';
    const grow = panel.animate([{ height: h0 + 'px' }, { height: h1 + 'px' }], { duration: 320, easing: 'cubic-bezier(.65, 0, .35, 1)' });
    grow.onfinish = grow.oncancel = () => { panel.style.overflow = ''; };
  });
}
