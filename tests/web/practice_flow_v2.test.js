const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = p => fs.readFileSync(p, 'utf8');
test('stepper is display only and return uses goStep', () => {
  const html = read('src/web/templates/index.html');
  const steps = html.match(/<ol class="steps"[\s\S]*?<\/ol>/)[0];
  assert.doesNotMatch(steps, /<button|data-step|tabindex|role="button"/);
  assert.match(read('src/web/static/js/main.js'), /returnPrepare'\)\.onclick = \(\) => goStep\(1\)/);
});
test('practice report hides the stepper', () => {
  assert.match(read('src/web/static/js/screens/practice.js'), /\$\('#steps'\)\.hidden = report/);
});
const vm = require('node:vm');
function pureFunction(file, name, next) {
  const source = read(file); const start = source.indexOf('export function ' + name); const end = source.indexOf(next, start);
  return vm.runInNewContext('(' + source.slice(start, end).replace('export function ', 'function ').trim() + ')');
}
test('practice again selects saved, fallback and sample sources', () => {
  const fn = pureFunction('src/web/static/js/screens/practice.js', 'practiceAgainSource', 'export async function practiceAgain');
  assert.equal(fn({script_id:'a', script_snapshot:'old'}, [{id:'a'}], []).kind, 'saved');
  assert.equal(fn({script_id:'a', script_snapshot:'old'}, [], []).kind, 'own');
  assert.equal(fn({script_snapshot:'sample'}, [], ['sample']).kind, 'sample');
});
test('unread tail excludes middle deletions and handles missing audio', () => {
  const fn = pureFunction('src/web/static/js/screens/report.js', 'tailDeletedIndexes', 'export function isTailWord');
  const a = [{ref_index:0,status:'del'}, {ref_index:1,status:'ok',start_s:1}, {ref_index:2,status:'del'}];
  assert.deepEqual([...fn(a)], [2]);
  assert.deepEqual([...fn([{ref_index:0,status:'del'}, {ref_index:1,status:'del'}])], [0,1]);
  assert.deepEqual([...fn([])], []);
});
test('unscored path opens dialog before coach or report and record again clears audio', () => {
  const p = read('src/web/static/js/screens/practice.js');
  const branch = p.slice(p.indexOf("if (m.sc.status !== 'ok')"), p.indexOf('const ses = Object.assign', p.indexOf("if (m.sc.status !== 'ok')")));
  assert.match(branch, /showUnscoredPanel\(\)/); assert.doesNotMatch(branch, /prefetchCoachNote|mountReport|sessions\.push/);
  assert.match(p, /recordAgainUnscored\(\)[\s\S]*?S\.audio = null[\s\S]*?closeModal\('unscoredPanel'/);
  assert.match(read('src/web/templates/index.html'), /id="unscoredPanel" role="dialog" aria-modal="true"/);
});
test('unscored completion shows dialog without coach or report, and retry clears recording', async () => {
  const source = read('src/web/static/js/screens/practice.js');
  const code = source.slice(source.indexOf('let pendingUnscored = null;'), source.indexOf('export function discardPracticeReport')).replaceAll('export ', '');
  const calls = [], nodes = new Map();
  const $ = key => { if (!nodes.has(key)) nodes.set(key, { textContent: '', focus() { calls.push('focus'); } }); return nodes.get(key); };
  const S = { user: {}, screen: 'practice', pickerTab: 'own', audio: { file: 'audio' }, sessions: [] };
  const ctx = { S, $, T: x => x, EvaluateClient: { mapResult: () => ({ an: {}, sc: { status: 'insufficient_audio', reason: 'off_script', overall: null } }) }, document: { dispatchEvent: () => calls.push('event') }, CustomEvent: class {}, openModal: () => calls.push('dialog'), closeModal: () => calls.push('close'), dropRecording: () => calls.push('drop'), renderPractice: () => calls.push('render'), prefetchCoachNote: () => calls.push('coach'), mountReport: () => calls.push('report') };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  await ctx.finishEvalReal({}, { text: 'hello' }, true, () => calls.push('end'));
  assert.deepEqual(calls, ['event', 'end', 'render', 'dialog']); assert.equal(S.sessions.length, 0);
  ctx.recordAgainUnscored(); assert.equal(S.audio, null); assert.deepEqual(calls.slice(-4), ['drop', 'close', 'render', 'focus']);
});

function retryHarness({ lock = null, saved = [], fail = false, session = { script_id: 'id', script_snapshot: 'session text' } } = {}) {
  const source = read('src/web/static/js/screens/practice.js');
  const code = source.slice(source.indexOf('export function discardPracticeReport'), source.indexOf('/* ---- recordings waiting')).replaceAll('export ', '');
  const events = [], nodes = new Map();
  const $ = key => { if (!nodes.has(key)) nodes.set(key, { value: '', dataset: {}, classList: { remove() {} } }); return nodes.get(key); };
  const S = { screen: 'practice', user: {}, practiceReport: { session }, audio: {}, texts: {}, savedScripts: saved };
  const ctx = { S, $, practiceSourceLock: lock, pendingUnscored: null, SAMPLE_TEXTS: ['sample'], T: x => x,
    dropRecording: () => events.push('drop'), renderPractice: () => events.push('render'), clearMarks: () => events.push('clear'), updateOwnCount: () => events.push('count'),
    loadSavedScripts: async () => { events.push('load'); if (fail) throw Error('offline'); },
    pickSavedScript: async id => { events.push('pick:' + id); return true; }, pickSample: () => events.push('sample') };
  vm.createContext(ctx); vm.runInContext(code, ctx); return { ctx, S, events, $ };
}
test('practiceAgain renders immediately and restores saved, missing, sample and locked sources', async () => {
  for (const [options, tab] of [[{saved:[{id:'id'}]}, 'mine'], [{}, 'own'], [{session:{script_snapshot:'sample'}}, 'sample'], [{lock:{}}, undefined]]) {
    const h = retryHarness(options); const done = h.ctx.practiceAgain();
    assert.deepEqual(h.events.slice(0, 2), ['drop', 'render']); assert.equal(h.S.audio, null); assert.equal(h.S.practiceReport, null);
    await done; assert.equal(h.S.pickerTab, tab); assert.equal(h.events.at(-1), 'render');
    if (tab === 'own') { assert.equal(h.$('#ownText').value, 'session text'); assert.ok(h.events.includes('clear')); assert.ok(h.events.includes('count')); }
    if (options.lock) assert.ok(!h.events.includes('load'));
  }
});
test('practiceAgain falls back to session text on load failure', async () => {
  const h = retryHarness({fail:true}); await h.ctx.practiceAgain();
  assert.equal(h.S.texts.own.text, 'session text'); assert.equal(h.events.at(-1), 'render');
});
test('tail detection and seeking use both alignment representations', () => {
  const source = read('src/web/static/js/screens/report.js');
  const code = source.slice(source.indexOf('export function tailDeletedIndexes'), source.indexOf('/* ---- charts ----')).replaceAll('export ', '');
  const classes = new Set(), error = { classList: {add: x => classes.add(x), remove: x => classes.delete(x)} }, calls = [];
  const words = [{i:0,status:'ok',start:1,end:2},{i:1,status:'missing',start:null}];
  const S = {currentSession:{an:{words}}}; const ctx = {S, $: () => error, T: x => x, seekTo: (...x) => calls.push(x)};
  vm.createContext(ctx); vm.runInContext(code, ctx);
  assert.equal(ctx.isTailWord(S.currentSession, 1), true);
  S.currentSession.raw = { alignment: [{ref_index:0,status:'ok',start_s:1},{ref_index:1,status:'del'}] };
  assert.equal(ctx.isTailWord(S.currentSession, 1), true); ctx.seekWord(1); assert.equal(calls.length, 0); assert.ok(classes.has('show'));
  ctx.seekWord(0); assert.equal(calls.length, 1); assert.ok(!classes.has('show'));
});
test('phone Back in Record never returns to Prepare', () => {
  const source = read('src/web/static/js/back_nav.js'); const code = source.slice(source.indexOf('function stepBack()'), source.indexOf('function push()'));
  const calls = []; const S = {screen:'practice', view:'app', modal:[], rec:null};
  const hidden = {hidden:true}, ctx = {S, openCsel:null, $: () => hidden, $$: () => [], isNavDrawerOpen:()=>false, isMineDrawerOpen:()=>false, studioSavedOpen:()=>false, practiceStep:()=>2, go: x => calls.push(x), goStep: x => calls.push('step:'+x), shown:()=>false};
  vm.createContext(ctx); vm.runInContext(code, ctx); ctx.stepBack(); assert.deepEqual(calls,['home']);
  calls.length = 0; S.rec = {}; ctx.stepBack(); assert.deepEqual(calls,[]);
});

test('pending unscored is cleared on logout or user change', async () => {
  const source = read('src/web/static/js/screens/practice.js');
  const code = source.slice(source.indexOf('let pendingUnscored = null;'), source.indexOf('export function discardPracticeReport')).replaceAll('export ', '');
  for (const nextUser of [null, {id:'other'}]) {
    const calls = [], S = {user:{id:'first'}, screen:'home', sessions:[]};
    const ctx = {S, $: () => ({textContent:''}), T:x=>x, EvaluateClient:{mapResult:()=>({an:{},sc:{status:'insufficient_audio',reason:'off_script'}})}, document:{dispatchEvent(){}}, CustomEvent:class {}, showEvalNotice:()=>calls.push('notice'), openModal:()=>calls.push('dialog')};
    vm.createContext(ctx); vm.runInContext(code, ctx);
    await ctx.finishEvalReal({}, {text:'hello'}, false, () => {});
    S.user = nextUser; ctx.clearPendingUnscored(); S.screen = 'practice'; ctx.showUnscoredPanel();
    assert.deepEqual(calls, ['notice']);
  }
  assert.match(read('src/web/static/js/modals/baseline_gate.js'), /clearPendingUnscored\(\);\s*S\.user = null/);
  assert.match(read('src/web/static/js/modals/auth_panel.js'), /if \(S\.user\?\.id !== p\.id\) clearPendingUnscored\(\)/);
});
test('minimized evaluation finishing on Practice opens the unscored dialog', async () => {
  const source = read('src/web/static/js/screens/practice.js');
  const code = source.slice(source.indexOf('let pendingUnscored = null;'), source.indexOf('export function discardPracticeReport')).replaceAll('export ', '');
  const calls = [], S = {user:{}, screen:'practice', evaluation:{background:true}, sessions:[]};
  const ctx = {S, $:()=>({textContent:''}), T:x=>x, EvaluateClient:{mapResult:()=>({an:{},sc:{status:'insufficient_audio',reason:'off_script'}})}, document:{dispatchEvent(){}}, CustomEvent:class {}, renderPractice:()=>calls.push('render'), openModal:id=>calls.push(id), showEvalNotice:()=>calls.push('notice')};
  vm.createContext(ctx); vm.runInContext(code, ctx);
  await ctx.finishEvalReal({}, {text:'hello'}, false, () => { S.evaluation = null; });
  assert.deepEqual(calls, ['render', 'unscoredPanel']);
});
