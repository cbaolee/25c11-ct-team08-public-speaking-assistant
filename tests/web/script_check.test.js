'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {cpToUtf16Index, buildSegments} = require('../../src/web/static/js/script_check.js');
test('code point offsets map to UTF-16', () => { const map = cpToUtf16Index('a😀中b'); assert.deepEqual([0,1,2,3,4].map(map), [0,1,3,4,5]); });
test('segments cover text and split overlaps and adjacent findings', () => {
 const text = '😀 bad word next'; const findings = [{start:2,end:10},{start:6,end:10},{start:10,end:15},{start:0,end:30},{start:3,end:3}];
 const segments = buildSegments(text, findings); assert.equal(segments.map(s => s.text).join(''), text);
 assert.ok(segments.some(s => s.text === 'word' && s.findings.join(',') === '0,1'));
 assert.ok(segments.some(s => s.findings.join(',') === '2')); assert.ok(segments.every(s => !s.findings.includes(3)));
 assert.equal(text.slice(segments[1].start, segments[1].end), 'bad ');
});
test('Use this script goes straight to Record without a server check (ADR-026)', () => {
 const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
 const dir = path.join(__dirname, '../../src/web/static/js');
 const files = fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.js'));
 for (const f of files) assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes('/api/scripts/validate'), f);
 const src = fs.readFileSync(path.join(dir, 'screens/practice.js'), 'utf8').replace(/\r\n/g, '\n');
 const line = src.split('\n').find(l => l.startsWith('export function practiceNow()'));
 assert.ok(line);
 const calls = [];
 const ctx = { clearMarks: () => calls.push('clear'), goStep: i => calls.push('step' + i) };
 vm.createContext(ctx); vm.runInContext(line.replace('export ', '') + '\nthis.run = practiceNow;', ctx);
 ctx.run();
 assert.deepEqual(calls, ['clear', 'step2']);
 const useScript = src.slice(src.indexOf('export function useScript()'), src.indexOf('/* Save script (Own tab)'));
 assert.ok(useScript.includes('practiceNow()'));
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
test('navigation and paragraph offsets', () => {
 const {nextIssue, flatOffsets} = require('../../src/web/static/js/script_check.js');
 const findings = [{kind:'unsafe',text:'Bad',start:4,end:7}, {kind:'unsafe',text:'x',start:0,end:1}, {kind:'unsafe',text:'bad',start:8,end:11}, {kind:'unsafe',text:'z',start:12,end:13}];
 assert.equal(nextIssue(findings, 12, 1), findings[1]); assert.equal(nextIssue(findings, 0, -1), findings[3]);
 assert.deepEqual(flatOffsets('😀a\n \nbad', [{start:5,end:8}]).map(f => [f.start, f.end]), [[5, 8]]);
});

test('flat paragraph model maps text node boundaries including emoji and empty paragraphs', () => {
 const {flatParts} = require('../../src/web/static/js/script_check.js');
 const model = flatParts([['a', '??'], [''], ['bad'], ['  ']]);
 assert.equal(model.text, 'a??\n\n\n\nbad');
 assert.deepEqual(model.entries.map(({start,end}) => [start,end]), [[0,1],[1,3],[5,5],[7,10]]);
});


test('locates rejected sentences by code point in order', () => {
 const { locateFindings } = require('../../src/web/static/js/script_check.js');
 const f = (text, start, end) => ({ text, start, end });
 assert.deepEqual(locateFindings('\ud83d\ude00 bad', [f('bad', 2, 5)]), [f('bad', 2, 5)]);
 assert.deepEqual(locateFindings('  bad', [f('bad', 0, 3)]), [f('bad', 2, 5)]);
 assert.deepEqual(locateFindings('safe', [f('bad', 0, 3)]), []);
 assert.deepEqual(locateFindings('bad bad', [f('bad', 0, 3), f('bad', 1, 4)]), [f('bad', 0, 3), f('bad', 4, 7)]);
});
