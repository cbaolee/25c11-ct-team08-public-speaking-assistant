'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {cpToUtf16Index, buildSegments, summarize, nextAction, checkKey, kindGroup, visibleRows} = require('../../src/web/static/js/script_check.js');
test('code point offsets map to UTF-16', () => { const map = cpToUtf16Index('a😀中b'); assert.deepEqual([0,1,2,3,4].map(map), [0,1,3,4,5]); });
test('segments cover text and split overlaps and adjacent findings', () => {
 const text = '😀 bad word next'; const findings = [{start:2,end:10},{start:6,end:10},{start:10,end:15},{start:0,end:30},{start:3,end:3}];
 const segments = buildSegments(text, findings); assert.equal(segments.map(s => s.text).join(''), text);
 assert.ok(segments.some(s => s.text === 'word' && s.findings.join(',') === '0,1'));
 assert.ok(segments.some(s => s.findings.join(',') === '2')); assert.ok(segments.every(s => !s.findings.includes(3)));
 assert.equal(text.slice(segments[1].start, segments[1].end), 'bad ');
});
test('summarize groups findings', () => assert.deepEqual(summarize(['unsafe','misspelled','unknown_word','non_english','non_english_passage'].map(kind => ({kind}))), {unsafe:1,spelling:2,language:2}));
test('outcomes fail closed', () => {
 for (const [res, expected] of [[{ok:true,body:{status:'pass'}},'record'],[{ok:true,body:{status:'pass_basic'}},'record_basic'],[{ok:true,body:{status:'blocked'}},'blocked'],[{ok:false,status:503},'error'],[{ok:false},'error'],[{ok:false,status:422,body:{error_code:'script_too_long'}},'invalid'],[{ok:true,body:{status:'other'}},'error']]) assert.equal(nextAction(res), expected);
 assert.notEqual(checkKey('a','generated'),checkKey('a','my_script'));
});


test('every script check view i18n key exists', () => {
 const fs = require('node:fs'), path = require('node:path');
 const i18n = fs.readFileSync(path.join(__dirname, '../../src/web/static/js/i18n.js'), 'utf8');
 const view = fs.readFileSync(path.join(__dirname, '../../src/web/static/js/screens/script_check_view.js'), 'utf8');
 const hasKey = key => i18n.includes(' ' + key.split('.')[1] + ':');
 const keys = [...view.matchAll(/['\"](check\.[A-Za-z0-9]+)['\"]/g)].map(match => match[1]);
 assert.ok(keys.length > 0);
 for (const key of keys) assert.ok(hasKey(key), key);
});

test('practice gate uses mock validation, caches passes, blocks failures and guards requests', async () => {
 const fs = require('node:fs'), vm = require('node:vm');
 const src = fs.readFileSync(require('node:path').join(__dirname, '../../src/web/static/js/screens/practice.js'), 'utf8').replace(/\r\n/g, '\n');
 const code = src.slice(src.indexOf('let checking = false,'), src.indexOf('export function goStep(i)')).replaceAll('export ', '').replace(/function renderOwnMarks\(\) \{[\s\S]*?\n\}\nfunction jumpOwn/, 'function renderOwnMarks() {}\nfunction jumpOwn');
 const nodes = new Map();
 const node = key => { if (!nodes.has(key)) nodes.set(key, { hidden: true, disabled: false, value: 'hello', replaceChildren() {}, querySelector() { return null; }, querySelectorAll() { return []; }, focus() {} }); return nodes.get(key); };
 let response, requests = 0, passed = 0, banner, bannerOptions;
 const S = { pickerTab: 'own', texts: { own: { text: 'hello' } } };
 const ctx = { S, window: { ScriptCheck: { nextAction, checkKey, cpToUtf16Index, nextIssue: require('../../src/web/static/js/script_check.js').nextIssue } }, $: node, T: x => x, setTimeout, clearTimeout,
  busy: () => () => {}, api: async () => { requests++; return response(); },
  hideBanner() {}, hideBasicNotice() {}, showBasicNotice() {}, showBanner: (kind, opts) => { banner = kind; bannerOptions = opts; },
  paintMinePreview() {} };
 vm.createContext(ctx); vm.runInContext(code + '\nthis.check = checkScriptThen;', ctx);
 response = () => Promise.resolve({ ok: true, status: 200, json: async () => ({ status: 'pass' }) });
 await ctx.check(() => passed++); await ctx.check(() => passed++);
 assert.equal(requests, 1); assert.equal(passed, 2);
 S.texts.own.text = node('#ownText').value = 'blocked';
 response = () => Promise.resolve({ ok: true, status: 200, json: async () => ({ status: 'blocked', findings: [] }) });
 await ctx.check(() => passed++); assert.equal(banner, 'blocked'); assert.equal(passed, 2);
 S.texts.own.text = '\u{1F600} bad'; node('#ownText').value = '  \u{1F600} bad  ';
 let selection; node('#ownText').setSelectionRange = (start, end) => { selection = [start, end]; };
 response = () => Promise.resolve({ ok: true, status: 200, json: async () => ({ status: 'blocked', findings: [{start:2,end:5}] }) });
 await ctx.check(() => passed++); bannerOptions.onJump({ items: bannerOptions.findings }); assert.deepEqual(selection, [5, 8]);
 bannerOptions.onEdit(); assert.deepEqual(selection, [5, 8]);
 S.texts.own.text = node('#ownText').value = 'failure';
 response = () => Promise.reject(new Error('network'));
 await ctx.check(() => passed++); assert.equal(banner, 'error'); assert.equal(passed, 2);
 let release; response = () => new Promise(resolve => { release = resolve; });
 const pending = ctx.check(() => passed++); await ctx.check(() => passed++);
 assert.equal(node('#useScript').disabled, true); assert.equal(requests, 5);
 release({ ok: true, status: 200, json: async () => ({ status: 'pass_basic' }) });
 await pending; assert.equal(passed, 3);
});

test('finding groups and collapsed row counts', () => {
 assert.deepEqual(['unsafe','misspelled','unknown_word','non_english','non_english_passage'].map(kindGroup), ['unsafe','spell','spell','lang','lang']);
 assert.deepEqual(visibleRows(3), {shown:3,hidden:0}); assert.deepEqual(visibleRows(8), {shown:5,hidden:3});
});

test('track edits keeps unaffected ranges and removes changed or extended words', () => {
 const {trackEdit} = require('../../src/web/static/js/script_check.js');
 const item = {start: 2, end: 5, text: 'bad', scope: 'word'};
 assert.equal(trackEdit('a bad!', 'xa bad!', [item]).items[0].start, 3);
 assert.equal(trackEdit('a bad!', 'a bad!!', [item]).items[0].start, 2);
 for (const text of ['a bXd!', 'a !', 'a bads!']) assert.equal(trackEdit('a bad!', text, [item]).removed, 1);
 assert.equal(trackEdit('a bad!', 'a bad!', [item]).removed, 0);
 assert.equal(trackEdit('a bad!', 'a bXd!', [{...item, scope: 'paragraph'}]).removed, 1);
});
test('groups, navigation, case and paragraph offsets', () => {
 const {groupFindings, nextIssue, matchCase, flatOffsets} = require('../../src/web/static/js/script_check.js');
 const findings = [{kind:'misspelled',text:'Bad',start:4,end:7}, {kind:'unsafe',text:'x',start:0,end:1}, {kind:'misspelled',text:'bad',start:8,end:11}, {kind:'non_english',text:'z',start:12,end:13}];
 const groups = groupFindings(findings);
 assert.deepEqual(groups.map(g => g.group), ['unsafe', 'spell', 'lang']);
 assert.equal(groups[1].count, 2); assert.equal(groups[1].rows.length, 1);
 assert.equal(nextIssue(findings, 12, 1), findings[1]); assert.equal(nextIssue(findings, 0, -1), findings[3]);
 assert.equal(matchCase('Recieve', 'receive'), 'Receive'); assert.equal(matchCase('recieve', 'receive'), 'receive');
 assert.equal(matchCase('TEH', 'the'), 'THE'); assert.equal(matchCase('Teh', 'the'), 'The');
 assert.equal(matchCase('teh', 'the'), 'the'); assert.equal(matchCase('I', 'idea'), 'Idea');
 assert.equal(matchCase('T-3EH', 'the'), 'THE');
 assert.deepEqual(flatOffsets('😀a\n \nbad', [{start:5,end:8}]).map(f => [f.start, f.end]), [[5, 8]]);
});

test('flat paragraph model maps text node boundaries including emoji and empty paragraphs', () => {
 const {flatParts} = require('../../src/web/static/js/script_check.js');
 const model = flatParts([['a', '??'], [''], ['bad'], ['  ']]);
 assert.equal(model.text, 'a??\n\n\n\nbad');
 assert.deepEqual(model.entries.map(({start,end}) => [start,end]), [[0,1],[1,3],[5,5],[7,10]]);
});

test('replacement plan uses each occurrence case and descending offsets', () => {
 const {replacementPlan, trackEdit} = require('../../src/web/static/js/script_check.js');
 const row = {items: [{start:0,end:3,text:'Bad',scope:'word'}, {start:4,end:7,text:'bad',scope:'word'}]};
 assert.deepEqual(replacementPlan(row, 'good'), [{start:4,end:7,text:'good'}, {start:0,end:3,text:'Good'}]);
 let text = 'Bad bad', items = row.items;
 for (const plan of replacementPlan(row, 'good')) { const next = text.slice(0, plan.start) + plan.text + text.slice(plan.end); items = trackEdit(text, next, items).items; text = next; }
 assert.equal(text, 'Good good'); assert.equal(items.length, 0);
});

test('locates rejected sentences by code point in order', () => {
 const { locateFindings } = require('../../src/web/static/js/script_check.js');
 const f = (text, start, end) => ({ text, start, end });
 assert.deepEqual(locateFindings('\ud83d\ude00 bad', [f('bad', 2, 5)]), [f('bad', 2, 5)]);
 assert.deepEqual(locateFindings('  bad', [f('bad', 0, 3)]), [f('bad', 2, 5)]);
 assert.deepEqual(locateFindings('safe', [f('bad', 0, 3)]), []);
 assert.deepEqual(locateFindings('bad bad', [f('bad', 0, 3), f('bad', 1, 4)]), [f('bad', 0, 3), f('bad', 4, 7)]);
});
