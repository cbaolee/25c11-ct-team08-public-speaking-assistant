const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const practice = fs.readFileSync('src/web/static/js/screens/practice.js', 'utf8');
const report = fs.readFileSync('src/web/static/js/screens/report.js', 'utf8');

test('Practice has two steps and polling preserves client stages', () => {
  const html = fs.readFileSync('src/web/templates/index.html', 'utf8');
  assert.equal((html.match(/id="st[12]"/g) || []).length, 2);
  assert.doesNotMatch(html, /id="st3"/);
  assert.doesNotMatch(practice, /\[1, 2, 3\]/);
  assert.match(practice, /if \(el\.hasAttribute\('data-client'\)\) return;/);
});
function setup(mode) {
  const code = practice.slice(practice.indexOf('export async function finishEvalReal'), practice.indexOf('/* ---- recordings waiting')).replaceAll('export ', '');
  const events = [], stages = [], nodes = new Map();
  const $ = (key, parent) => parent ? parent[key] : (nodes.get(key) || (nodes.set(key, { hidden: false, dataset: {}, focus() {} }), nodes.get(key)));
  const stage = { dataset: {}, '.ev-icon': {}, '.ev-status': {} }; stages.push(stage);
  const S = { user: {}, pickerTab: 'own', texts: {}, screen: 'practice', audio: { file: 'a' }, sessions: [], nextId: 1 };
  let resolve;
  const ctx = { S, CONFIG: { COACH: { reportWaitS: 8 } }, EvaluateClient: { mapResult: () => ({ sc: { status: 'ok', overall: 90 }, an: {} }) }, URL: { createObjectURL: () => 'blob' }, Date, $, $$: () => stages, T: x => x, dropRecording: () => events.push('drop'), document: { dispatchEvent: () => events.push('dispatch') }, CustomEvent: class {}, coachNoteMode: () => mode, prefetchCoachNote: (_, ms) => { events.push(['wait', ms]); return new Promise(r => { resolve = r; }); }, showEvalNotice: () => events.push('notice'), renderPractice: () => events.push('render'), toast: () => events.push('toast'), go: () => {}, openConfirmDialog: () => {}, safeRun: () => {}, RENDER: {} };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  return { ctx, S, events, stage, resolve: () => resolve() };
}
test('completion dispatches before coach wait, then displays report', async () => {
  const h = setup('remote'), txt = { text: 'hello' };
  const done = h.ctx.finishEvalReal({ saved: true, session_id: 'id' }, txt, false, () => h.events.push('end'));
  assert.deepEqual(h.events.slice(0, 3), ['drop', 'dispatch', ['wait', 8000]]);
  assert.equal(h.stage.dataset.state, 'running');
  h.resolve(); await done;
  assert.equal(h.stage.dataset.state, 'done');
  assert.equal(h.S.practiceReport.txt, txt);
  assert.deepEqual(h.events.slice(-3), ['end', 'render', 'toast']);
  assert.equal(h.S.practiceReport.session.script_snapshot, 'hello');
});
test('foreground completion while away is shown when Practice is rendered again', async () => {
  const h = setup('remote'), txt = { text: 'hello' };
  const done = h.ctx.finishEvalReal({ saved: true, session_id: 'id' }, txt, false);
  h.S.screen = 'home'; h.resolve(); await done;
  assert.equal(h.S.practiceReport.txt, txt);
  assert.equal(h.S.practiceReport.tab, 'own');
  assert.equal(h.events.includes('render'), false);
  assert.equal(h.events.includes('notice'), true);
  const nodes = new Map(), mounted = [];
  const $ = key => { if (key === '.screen.active') return null; if (!nodes.has(key)) nodes.set(key, { hidden: false, dataset: {}, focus() {}, classList: { toggle() {} } }); return nodes.get(key); };
  const renderStart = practice.slice(practice.indexOf('export function renderPractice()'), practice.indexOf("  ['mine', 'sample', 'own'].forEach")) + '}';
  const ctx = { S: h.S, $, T: x => x, endLeaving() {}, mountReport: host => mounted.push(host), renderReportBody: session => mounted.push(session) };
  vm.createContext(ctx); vm.runInContext(renderStart.replace('export ', ''), ctx);
  assert.match(practice, /RENDER\.practice = function \(\) \{\s*renderSavedLists\(\); paintFollowWpm\(\); renderPractice\(\);/);
  const nav = fs.readFileSync('src/web/static/js/nav.js', 'utf8');
  const goCode = nav.slice(nav.indexOf('export function go(name, opts)'), nav.indexOf('let evalNoticeTimer')).replace('export ', '');
  Object.assign(ctx, { RENDER: { practice: ctx.renderPractice }, clearEvalNotice() {}, screenPos: () => 0, stopPlayback() {}, $$: () => [], screenId: name => name, moveNavPill() {}, moveSegPills() {}, scrollKey: name => name, window: { scrollY: 0, scrollTo() {} }, document: { documentElement: {} }, getComputedStyle: () => ({ getPropertyValue: () => '' }), setTimeout() {}, syncScrollThumb() {}, focusHeading() {} });
  h.S.scrollPos = {}; vm.runInContext(goCode, ctx); ctx.go('practice');
  assert.equal($('#practicePanel').hidden, true); assert.equal($('#practiceReport').hidden, false);
  assert.equal(mounted[0], $('#practiceReportHost')); assert.equal(mounted[1], h.S.practiceReport.session);
});
test('foreground completion after logout does not retain a report', async () => {
  const h = setup('remote');
  const done = h.ctx.finishEvalReal({}, { text: 'hello' }, false);
  h.S.user = null; h.resolve(); await done;
  assert.equal(h.S.practiceReport, undefined); assert.equal(h.events.includes('toast'), false);
});
test('word coach remains open for a report mounted in Practice', () => {
  const coach = fs.readFileSync('src/web/static/js/screens/word_coach.js', 'utf8');
  const observer = coach.slice(coach.indexOf('new MutationObserver('));
  const visible = report.slice(report.indexOf('export function reportVisible()'), report.indexOf("window.addEventListener('resize'"));
  const session = {}, host = {}, main = { parentElement: host }, nodes = { '#repMain': main, '#practiceReportHost': host, '#screenReport': {} };
  let callback, closed = false;
  const ctx = { S: { screen: 'practice', view: 'app', currentSession: session, practiceReport: { session } }, session, $: key => nodes[key], closeWordCoach: () => { closed = true; }, document: { documentElement: {} }, MutationObserver: class { constructor(fn) { callback = fn; } observe() {} } };
  vm.createContext(ctx); vm.runInContext(visible.replace('export ', '') + observer, ctx);
  callback(); assert.equal(closed, false);
  ctx.S.screen = 'home'; callback(); assert.equal(closed, true);
});
for (const mode of ['none', 'client-rule']) test(`${mode} skips coach wait`, async () => {
  const h = setup(mode); await h.ctx.finishEvalReal({}, { text: 'hi' }, false);
  assert.equal(h.stage.dataset.state, 'skipped'); assert.equal(h.events.some(x => Array.isArray(x)), false);
});
test('prefetch timeout uses configured maximum', async () => {
  const code = report.slice(report.indexOf('export function prefetchCoachNote'), report.indexOf('export async function loadCoachNote')).replace('export ', '');
  let timer, delay;
  const ctx = { CONFIG: { COACH: { reportWaitS: 8 } }, coachNoteMode: () => 'remote', coachCache: new Map(), fetchCoachNote: () => new Promise(() => {}), setTimeout: (fn, ms) => { timer = fn; delay = ms; } };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  const done = ctx.prefetchCoachNote({ id: 'id' }); assert.equal(delay, 8000); timer(); await done;
});
test('remote Practice report reloads as report', () => {
  const code = fs.readFileSync('src/web/static/js/reload_place.js', 'utf8').replaceAll('export ', '');
  const ctx = {}; vm.createContext(ctx); vm.runInContext(code, ctx);
  const place = ctx.placeOf({ user: { id: 'u' }, view: 'app', screen: 'practice', practiceReport: { session: { id: 's', remote: true } } }, 0, 1);
  assert.equal(place.screen, 'report'); assert.equal(place.session, 's'); assert.equal(place.from, 'practice');
});

test('mountReport moves both nodes in order and avoids repeated moves', () => {
  const code = report.slice(report.indexOf('export function mountReport'), report.indexOf('export function renderReportBody')).replace('export ', '');
  function container() { return { dataset: {}, children: [], append(...nodes) { for (const node of nodes) { if (node.parentElement) node.parentElement.children.splice(node.parentElement.children.indexOf(node), 1); this.children.push(node); node.parentElement = this; } } }; }
  const screen = container(), host = container(), state = {}, main = {}, nodes = { '#repState': state, '#repMain': main, '#screenReport': screen, '#practiceReportHost': host, '#repMeta': {}, '#repHeadActions': {} };
  screen.append(state, main); let ended = 0;
  const ctx = { $: key => nodes[key], S: { currentSession: { title: 'History' } }, RENDER: {}, T: x => x, endLeaving: () => ended++, renderReportBody() {}, go() {} };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  ctx.mountReport(host); ctx.mountReport(host); assert.deepEqual(host.children, [state, main]);
  ctx.RENDER.report(); assert.equal(ended, 1); assert.deepEqual(screen.children, [state, main]);
});
test('new script discards stale practice report before handoff', () => {
  const reader = fs.readFileSync('src/web/static/js/screens/script_reader.js', 'utf8');
  const code = reader.slice(reader.indexOf('export function runScriptAction'), reader.indexOf("  } else if (action === 'save')")) + '  } }';
  const S = { practiceReport: { txt: { text: 'old' }, tab: 'mine' }, texts: {} };
  const ctx = { S, TOPICS: {}, practiceLocked: () => false, discardPracticeReport: () => { S.practiceReport = null; }, closeCitePopover() {}, isMobileSheet: () => false, go() {}, practiceNow() { if (S.practiceReport) S.texts.mine = S.practiceReport.txt; } };
  vm.createContext(ctx); vm.runInContext(code.replace('export ', ''), ctx); ctx.runScriptAction({ text: 'new', title: 'New' }, 'practice');
  assert.equal(S.texts.mine.text, 'new'); assert.equal(S.practiceReport, null);
});
test('report navigation opens Practice before the displayed session finishes loading', async () => {
  const main = fs.readFileSync('src/web/static/js/main.js', 'utf8');
  const start = main.indexOf("    const g = e.target.closest('[data-go]');");
  const end = main.indexOf("    if (e.target.closest('[data-back]'))", start);
  const calls = [], session = {}; let release;
  const g = { closest: () => true, getAttribute: key => key === 'data-go' ? 'practice' : null };
  const ctx = { S: { currentSession: session }, practiceAgain: s => { calls.push(s); return new Promise(r => { release = r; }); }, closeUserMenu() {}, go: name => calls.push(name) };
  vm.createContext(ctx); vm.runInContext('async function click(e) {\n' + main.slice(start, end) + '\n}', ctx);
  const done = ctx.click({ target: { closest: () => g } });
  assert.deepEqual(calls, [session, 'practice']); release(); await done; assert.deepEqual(calls, [session, 'practice']);
});
test('foreground completion errors close overlay and show an error', async () => {
  const start = practice.indexOf('  const complete = () => {'); const end = practice.indexOf('  const tick = () => {', start);
  let closed = false, error; const S = { evaluation: {} }, ev = { result: {}, background: false };
  const ctx = { ev, txt: {}, end: () => { closed = true; S.evaluation = null; }, stopEvalTimers() {}, hideEvalDock() {}, S: { screen: 'practice' }, finishEvalReal: async () => { throw Error('mapResult'); }, showEvalError: x => { error = x; }, T: x => x, console: { error() {} } };
  vm.createContext(ctx); vm.runInContext(practice.slice(start, end) + 'complete();', ctx); await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, true); assert.equal(S.evaluation, null); assert.equal(error, 'eval.errServer');
});
test('each new evaluation restores Cancel buttons', () => {
  const start = practice.indexOf("  $('#ovCancel').hidden = false; $('#evDockCancel').hidden = false;");
  const nodes = { '#ovCancel': { hidden: true }, '#evDockCancel': { hidden: true } };
  vm.runInNewContext(practice.slice(start, practice.indexOf('\n', start)), { $: key => nodes[key] });
  assert.equal(nodes['#ovCancel'].hidden, false); assert.equal(nodes['#evDockCancel'].hidden, false);
});
