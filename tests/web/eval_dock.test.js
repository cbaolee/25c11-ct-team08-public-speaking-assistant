const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = path => fs.readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
test('evaluation controls and navigation use the minimized flow', () => {
  const practice = read('src/web/static/js/screens/practice.js');
  const main = read('src/web/static/js/main.js');
  const nav = read('src/web/static/js/nav.js');
  const back = read('src/web/static/js/back_nav.js');
  for (const name of ['goStep(i)', 'toggleRecording()', 'onAudioFile(e)', 'runEval()']) assert.ok(practice.includes(`export function ${name} {\n  if (S.evaluation) return;`));
  assert.match(main, /top === 'evaluatingOverlay'\) minimizeEval\(\)/);
  assert.match(back, /top === 'evaluatingOverlay'.*minimizeEval\(\)/);
  assert.match(nav, /if \(name === 'practice'\) clearEvalNotice\(\)/);
  assert.match(practice, /clearEvalNotice\(\);\n  hideEvalDock\(true\)/);
});

const vm = require('node:vm');
test('notice pauses for hover and focus, expires, navigates, and clears badges', () => {
  const src = read('src/web/static/js/nav.js');
  const code = src.slice(src.indexOf('let evalNoticeTimer')).replaceAll('export ', '');
  const classes = () => { const s = new Set(); return { add: (...xs) => xs.forEach(x => s.add(x)), remove: (...xs) => xs.forEach(x => s.delete(x)), contains: x => s.has(x), toggle: (x, on) => on ? s.add(x) : s.delete(x) }; };
  const button = {}, notice = { classList: classes(), style: {}, querySelector: () => button }, toggle = { classList: classes(), setAttribute() {}, removeAttribute() {}, getBoundingClientRect: () => ({ left: 10, width: 30 }) }, practice = { classList: classes(), getBoundingClientRect: () => ({ left: 20, width: 30 }) };
  const nodes = { '#navNotice': notice, '#navToggle': toggle, '#nav [data-go="practice"]': practice };
  let now = 0, next = 0, timers = new Map(), target;
  const advance = ms => { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); } };
  const labels = [{}, {}], listeners = new Set();
  const ctx = { $: x => nodes[x], $$: () => labels, MOBILE_NAV_QUERY: 'mobile', window: { addEventListener: (e, fn) => listeners.add(fn), removeEventListener: (e, fn) => listeners.delete(fn) }, T: x => x, CONFIG: { EVAL_DONE_NOTICE_MS: 6000 }, Date: { now: () => now }, matchMedia: () => ({ matches: false }), go: x => { target = x; }, setTimeout: (fn, ms) => { const id = ++next; timers.set(id, { fn, at: now + ms }); return id; }, clearTimeout: id => timers.delete(id) };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  ctx.showEvalNotice(false); assert.ok(notice.classList.contains('show')); assert.ok(toggle.classList.contains('eval-badge')); assert.ok(practice.classList.contains('eval-badge'));
  advance(2000); notice.onmouseenter(); notice.onfocusin(); advance(9000); notice.onmouseleave(); advance(9000); assert.ok(notice.classList.contains('show'));
  notice.onfocusout(); advance(3999); assert.ok(notice.classList.contains('show')); advance(1); assert.equal(notice.classList.contains('show'), false);
  button.onclick(); assert.equal(target, 'practice');
  ctx.showEvalNotice(true, 'offline'); assert.equal(labels[0].textContent, 'eval.failBadge'); assert.equal(labels[1].textContent, 'eval.failBadge'); assert.equal(button.textContent, 'eval.failNotice'); assert.equal(button.title, 'offline'); assert.ok(notice.classList.contains('is-error')); ctx.clearEvalNotice(); assert.equal(timers.size, 0); assert.equal(toggle.classList.contains('eval-badge'), false); assert.equal(practice.classList.contains('eval-badge'), false);
});

test('evaluation guards reject actions before accessing dependent state', () => {
  const src = read('src/web/static/js/screens/practice.js');
  for (const name of ['goStep', 'toggleRecording', 'onAudioFile', 'runEval']) {
    const start = src.indexOf('export function ' + name + '('), guard = src.indexOf('  if (S.evaluation) return;', start);
    const code = src.slice(start, guard + '  if (S.evaluation) return;'.length).replace('export ', '') + '\n}';
    const ctx = { S: { evaluation: {} } }; vm.createContext(ctx); vm.runInContext(code, ctx); assert.doesNotThrow(() => ctx[name](1));
  }
});

test('Escape minimizes the panel without cancelling or leaving Practice', () => {
  const main = read('src/web/static/js/main.js'), practice = read('src/web/static/js/screens/practice.js');
  const start = practice.indexOf('export function minimizeEval()'), end = practice.indexOf('export function toggleEvalDock()', start);
  const S = { screen: 'practice', evaluation: { background: false } }, calls = [];
  const dock = { classList: { toggle: (...args) => calls.push(args) } }, head = { focus: opts => calls.push(['focus', opts.preventScroll]) };
  const ctx = { S, closeModal: (...a) => calls.push(a), showEvalDock: () => calls.push('dock'), $: id => id === '#evDockHead' ? head : dock };
  vm.createContext(ctx); vm.runInContext(practice.slice(start, end).replace('export ', ''), ctx);
  const line = main.split('\n').find(x => x.includes("if (top) { e.preventDefault(); if (top === 'evaluatingOverlay')"));
  Object.assign(ctx, { top: 'evaluatingOverlay', e: { preventDefault() {} }, cancelEval: () => calls.push('cancel'), go: () => calls.push('go') });
  vm.runInContext('(function(){' + line + '})()', ctx);
  assert.equal(S.evaluation.background, true); assert.equal(S.screen, 'practice'); assert.ok(!calls.includes('cancel')); assert.ok(!calls.includes('go')); assert.ok(calls.includes('dock')); assert.deepEqual(calls.find(x => Array.isArray(x) && x[0] === 'focus'), ['focus', true]);
});

test('discard and voice tab handlers do nothing while a job runs', () => {
  const main = read('src/web/static/js/main.js'), nodes = {}, S = { evaluation: {}, voiceTab: 'rec', audio: {} };
  const $ = id => nodes[id] ||= {}; let actions = 0;
  const ctx = { $, S, renderPractice: () => actions++, openConfirmDialog: () => actions++, T: x => x };
  vm.createContext(ctx);
  for (const id of ['voiceRecordTab', 'voiceUploadTab', 'recClear']) {
    const line = main.split('\n').find(x => x.includes("$('#" + id + "').onclick ="));
    vm.runInContext(line, ctx); nodes['#' + id].onclick();
  }
  assert.equal(actions, 0); assert.equal(S.voiceTab, 'rec'); assert.ok(S.audio);
});

test('dropEval clears an active job and its notice', () => {
  const src = read('src/web/static/js/screens/practice.js'), start = src.indexOf('export function dropEval()'), end = src.indexOf('function stopEvalTimers', start);
  let cleared = 0, aborted = 0, hidden = 0; const S = { evaluation: { ctrl: { abort: () => aborted++ } }, practiceReport: {} };
  const ctx = { S, stopEvalTimers() {}, clearEvalNotice: () => cleared++, hideEvalDock: () => hidden++ };
  vm.createContext(ctx); vm.runInContext(src.slice(start, end).replace('export ', ''), ctx); ctx.dropEval();
  assert.equal(S.evaluation, null); assert.equal(S.practiceReport, null); assert.equal(cleared, 1); assert.equal(aborted, 1); assert.equal(hidden, 1);
});


test('real go toggles dock visibility when leaving and returning to Practice', () => {
  const src = read('src/web/static/js/nav.js');
  const code = src.slice(src.indexOf('export function go(name, opts)'), src.indexOf('let evalNoticeTimer')).replace('export ', '');
  const classes = new Set(), dock = { classList: { toggle: (x, on) => on ? classes.add(x) : classes.delete(x) } };
  const S = { user: {}, screen: 'practice', scrollPos: {} }, view = { hidden: true };
  const ctx = { S, $: x => x === '#evDock' ? dock : x === '#viewApp' ? view : null, $$: () => [], screenPos: () => 0, screenId: x => x, stopPlayback() {}, clearEvalNotice() {}, endLeaving() {}, moveNavPill() {}, moveSegPills() {}, RENDER: {}, scrollKey: x => x, document: { documentElement: {}, getElementById: () => null }, window: { scrollY: 0, scrollTo() {} }, getComputedStyle: () => ({ getPropertyValue: () => '64' }), setTimeout() {}, focusHeading() {}, heroLightsOn() {}, syncScrollThumb() {} };
  vm.createContext(ctx); vm.runInContext(code, ctx); ctx.go('home'); assert.ok(classes.has('is-away')); ctx.go('practice'); assert.ok(!classes.has('is-away'));
});

test('phone Back during evaluation reaches Home', () => {
  const src = read('src/web/static/js/back_nav.js');
  const code = src.slice(src.indexOf('function stepBack()'), src.indexOf('function push()'));
  let destination, steps = 0;
  const ctx = { S: { screen: 'practice', view: 'app', modal: [], evaluation: {} }, openCsel: null, $: () => ({ hidden: true }), $$: () => [], isNavDrawerOpen: () => false, isMineDrawerOpen: () => false, studioSavedOpen: () => false, shown: () => false, practiceStep: () => 2, goStep: () => steps++, go: x => { destination = x; } };
  vm.createContext(ctx); vm.runInContext(code, ctx); assert.equal(ctx.stepBack(), true); assert.equal(steps, 0); assert.equal(destination, 'home');
});
