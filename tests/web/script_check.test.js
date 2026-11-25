'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {cpToUtf16Index, buildSegments, summarize, nextAction, checkKey} = require('../../src/web/static/js/script_check.js');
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
 const src = fs.readFileSync(require('node:path').join(__dirname, '../../src/web/static/js/screens/practice.js'), 'utf8');
 const code = src.slice(src.indexOf('let checking = false;'), src.indexOf('export function goStep(i)')).replaceAll('export ', '');
 const nodes = new Map();
 const node = key => { if (!nodes.has(key)) nodes.set(key, { hidden: true, disabled: false, value: 'hello', replaceChildren() {}, querySelector() { return null; }, focus() {} }); return nodes.get(key); };
 let response, requests = 0, passed = 0, banner;
 const S = { pickerTab: 'own', texts: { own: { text: 'hello' } } };
 const ctx = { S, window: { ScriptCheck: { nextAction, checkKey } }, $: node, T: x => x, setTimeout, clearTimeout,
  busy: () => () => {}, api: async () => { requests++; return response(); },
  hideBanner() {}, hideBasicNotice() {}, showBasicNotice() {}, showBanner: kind => { banner = kind; },
  renderMarkedText() {}, bindTooltips() {}, jumpToFinding() {}, paintMinePreview() {} };
 vm.createContext(ctx); vm.runInContext(code + '\nthis.check = checkScriptThen;', ctx);
 response = () => Promise.resolve({ ok: true, status: 200, json: async () => ({ status: 'pass' }) });
 await ctx.check(() => passed++); await ctx.check(() => passed++);
 assert.equal(requests, 1); assert.equal(passed, 2);
 S.texts.own.text = node('#ownText').value = 'blocked';
 response = () => Promise.resolve({ ok: true, status: 200, json: async () => ({ status: 'blocked', findings: [] }) });
 await ctx.check(() => passed++); assert.equal(banner, 'blocked'); assert.equal(passed, 2);
 S.texts.own.text = node('#ownText').value = 'failure';
 response = () => Promise.reject(new Error('network'));
 await ctx.check(() => passed++); assert.equal(banner, 'error'); assert.equal(passed, 2);
 let release; response = () => new Promise(resolve => { release = resolve; });
 const pending = ctx.check(() => passed++); await ctx.check(() => passed++);
 assert.equal(node('#useScript').disabled, true); assert.equal(requests, 4);
 release({ ok: true, status: 200, json: async () => ({ status: 'pass_basic' }) });
 await pending; assert.equal(passed, 3);
});
