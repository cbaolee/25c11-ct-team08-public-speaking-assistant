'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const model = import('../../src/web/static/js/weekly_model.js');
const link = import('../../src/web/static/js/weekly_link.js');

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

test('weekly links need a real Monday', async () => {
  const { parseWeeklyLink } = await link;
  assert.deepEqual(parseWeeklyLink('?weekly=2026-11-23'), { week: '2026-11-23' });
  assert.equal(parseWeeklyLink('?weekly=2026-11-24'), null);   // a Tuesday
  assert.equal(parseWeeklyLink('?weekly=2026-02-30'), null);
  assert.equal(parseWeeklyLink('?weekly=x'), null);
  assert.equal(parseWeeklyLink('?other=1'), null);
});

test('a weekly link is kept through log in and used once', async () => {
  const { stashWeeklyLink, takeWeeklyLink } = await link;
  const values = new Map(), storage = { setItem: (k, v) => values.set(k, v), getItem: k => values.get(k), removeItem: k => values.delete(k) };
  let url; const history = { state: null, replaceState: (_, __, value) => { url = value; } };
  stashWeeklyLink({ pathname: '/', search: '?a=1&weekly=2026-11-23', hash: '' }, history, storage);
  assert.equal(url, '/?a=1');
  assert.deepEqual(takeWeeklyLink(storage), { week: '2026-11-23' });
  assert.equal(takeWeeklyLink(storage), null);
});
