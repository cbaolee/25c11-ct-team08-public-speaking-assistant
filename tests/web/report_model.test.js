'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const model = import('../../src/web/static/js/report_model.js');
const link = import('../../src/web/static/js/report_link.js');

test('plan sessions are read in the plan time zone', async () => {
  const { planItemStart } = await model;
  assert.equal(planItemStart({ date: '2026-11-30', time: '20:00' }, 'Asia/Ho_Chi_Minh'), Date.UTC(2026, 10, 30, 13, 0));
  assert.equal(planItemStart({ date: '2026-11-30', time: '20:00' }, 'UTC'), Date.UTC(2026, 10, 30, 20, 0));
  // New York changes to summer time on 8 Mar 2026: 09:00 is then UTC-4
  assert.equal(planItemStart({ date: '2026-03-09', time: '09:00' }, 'America/New_York'), Date.UTC(2026, 2, 9, 13, 0));
  assert.equal(planItemStart({ date: '2026-03-06', time: '09:00' }, 'America/New_York'), Date.UTC(2026, 2, 6, 14, 0));
});

test('only sessions still ahead can be added', async () => {
  const { upcomingItems } = await model;
  const plan = { timezone: 'UTC', items: [{ date: '2026-11-30', time: '08:00' }, { date: '2026-12-02', time: '08:00' }] };
  assert.deepEqual(upcomingItems(plan, Date.UTC(2026, 11, 1)).map(i => i.date), ['2026-12-02']);
  assert.deepEqual(upcomingItems(plan, Date.UTC(2026, 10, 29)).length, 2);
  assert.deepEqual(upcomingItems(null, 0), []);
});

test('day labels do not move with the browser time zone', async () => {
  const { dayLabel } = await model;
  assert.equal(dayLabel('2026-11-23'), '23 Nov');
  assert.equal(dayLabel('2026-11-30', true), 'Mon 30 Nov');
});

test('report links need a real Monday or a first day of a month', async () => {
  const { parseReportLink } = await link;
  assert.deepEqual(parseReportLink('?weekly=2026-11-23'), { kind: 'weekly', start: '2026-11-23' });
  assert.equal(parseReportLink('?weekly=2026-11-24'), null);   // a Tuesday
  assert.equal(parseReportLink('?weekly=2026-02-30'), null);
  assert.equal(parseReportLink('?weekly=x'), null);
  assert.deepEqual(parseReportLink('?monthly=2026-11-01'), { kind: 'monthly', start: '2026-11-01' });
  assert.equal(parseReportLink('?monthly=2026-11-02'), null);
  assert.equal(parseReportLink('?other=1'), null);
});

test('a report link is kept through log in and used once', async () => {
  const { stashReportLink, takeReportLink } = await link;
  const values = new Map(), storage = { setItem: (k, v) => values.set(k, v), getItem: k => values.get(k), removeItem: k => values.delete(k) };
  let url; const history = { state: null, replaceState: (_, __, value) => { url = value; } };
  stashReportLink({ pathname: '/', search: '?a=1&monthly=2026-11-01', hash: '' }, history, storage);
  assert.equal(url, '/?a=1');
  assert.deepEqual(takeReportLink(storage), { kind: 'monthly', start: '2026-11-01' });
  assert.equal(takeReportLink(storage), null);
});

test('summary numbers are marked after escaping', async () => {
  const { markNumbers } = await model;
  const esc = s => s.replace(/</g, '&lt;');
  assert.equal(markNumbers('You kept 2 of 3 <b>', esc), 'You kept <mark class="rc-num">2</mark> of <mark class="rc-num">3</mark> &lt;b>');
});

test('the trend chart draws one dot per day with a score', async () => {
  const { trendSvg, monthLabel } = await model;
  const svg = trendSvg([{ day: '2026-11-03', overall: 70 }, { day: '2026-11-04', overall: null }, { day: '2026-11-05', overall: 80 }], 'overall', { x: 'Day', y: 'Overall score', aria: 'Trend' });
  assert.equal((svg.match(/<circle/g) || []).length, 2);
  assert.match(svg, /<polyline/);
  assert.equal(monthLabel('2026-11-01'), 'November 2026');
});

test('practice next becomes short keys', async () => {
  const { practiceKeys } = await model;
  const keys = practiceKeys({ practice_next: [{ id: 'missed_words' }, { id: 'speed_up' }, { id: 'practice_semantic' }, { id: 'plan_week' }],
    mistake_words: [{ word: 'the', count: 3 }], wpm: { average: 122.5, low: 130, high: 160 }, scores: { semantic: 12.5 }, schedule: { done: 0, missed: 5 } }, 85);
  assert.deepEqual(keys, [
    { id: 'missed_words', label: 'Words missed', words: ['the'] },
    { id: 'speed_up', label: 'Push pace', value: '122.5 → 130 wpm' },
    { id: 'practice_semantic', label: 'Meaning match', value: '12.5 → 85' },
    { id: 'plan_week', label: 'Plan your week', value: '0 of 5 kept' }]);
});

test('an old report gets its trend from the sessions', async () => {
  const { trendFromSessions } = await model;
  const at = (d, h) => new Date(2026, 10, d, h).getTime();
  const pts = trendFromSessions([{ ts: at(24, 9), sc: { overall: 70, A: 80 } }, { ts: at(24, 18), sc: { overall: 80, A: 90 } }, { ts: at(30, 9), sc: { overall: 50 } }], '2026-11-23', '2026-11-29');
  assert.deepEqual(pts.map(p => [p.day, p.overall, p.accuracy, p.sessions]), [['2026-11-24', 75, 85, 2]]);
});


test('report links open the exact period and report missing periods', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const source = fs.readFileSync('src/web/static/js/screens/report_card.js', 'utf8');
  const start = source.indexOf('export async function openReportLink(');
  const code = source.slice(start, source.indexOf('/* ---- the browser', start)).replace('export ', '');
  const state = {}, calls = [], saved = [], notices = [];
  let response = { ok: true, j: { report: { id: 'exact' } } };
  const ctx = { reports: () => state, LIST_URL: { weekly: '/weekly', monthly: '/monthly' }, KIND_KEY: 'kind',
    localStorage: { setItem: (...args) => saved.push(args) }, renderReportCard: () => calls.push('render'),
    go: (screen, opts) => calls.push([screen, opts.scrollTo]), api: async url => { calls.push(url); return response; },
    readJson: value => value, T: key => key, toast: value => notices.push(value) };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  for (const kind of ['weekly', 'monthly']) {
    await ctx.openReportLink({ kind, start: '2026-11-01' });
    assert.equal(state.kind, kind);
    assert.equal(state[kind].report.id, 'exact');
    assert.ok(calls.includes('/' + kind + '/2026-11-01'));
  }
  response = { ok: false };
  await ctx.openReportLink({ kind: 'weekly', start: '2026-11-23' });
  assert.deepEqual(notices, ['reportCard.linkGone']);
  assert.equal(saved.length, 3);
  const before = calls.filter(x => typeof x === 'string' && x.startsWith('/')).length;
  await ctx.openReportLink({ kind: 'weekly' });
  assert.equal(calls.filter(x => typeof x === 'string' && x.startsWith('/')).length, before);
});

test('History contains the sessions table and no report picker', () => {
  const html = require('node:fs').readFileSync('src/web/templates/index.html', 'utf8');
  const section = html.slice(html.indexOf('<section class="panel hist"'), html.indexOf('</section>', html.indexOf('<section class="panel hist"')));
  assert.match(section, /id="historyBody"/);
  assert.match(section, /id="delAll"/);
  assert.doesNotMatch(section, /<select|histReport|histDetail|histBack/);
});
