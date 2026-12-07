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
test('practice again selects saved, fallback, sample and locked sources', () => {
  const fn = pureFunction('src/web/static/js/screens/practice.js', 'practiceAgainSource', 'export async function practiceAgain');
  assert.equal(fn({script_id:'a', script_snapshot:'old'}, [{id:'a'}], []).kind, 'saved');
  assert.equal(fn({script_id:'a', script_snapshot:'old'}, [], []).kind, 'own');
  assert.equal(fn({script_snapshot:'sample'}, [], ['sample']).kind, 'sample');
  assert.equal(fn({script_snapshot:'sample'}, [], ['sample'], {}).kind, 'locked');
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
  await ctx.finishEvalReal({}, { text: 'hello' }, false, () => calls.push('end'));
  assert.deepEqual(calls, ['event', 'end', 'render', 'dialog']); assert.equal(S.sessions.length, 0);
  ctx.recordAgainUnscored(); assert.equal(S.audio, null); assert.deepEqual(calls.slice(-4), ['drop', 'close', 'render', 'focus']);
});
