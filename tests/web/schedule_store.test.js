'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const store = import('../../src/web/static/js/schedule/schedule_store.js');
test('counts occurrences before a date and respects the end', async () => {
  const { countOccurrencesBefore, remainingCount } = await store;
  const event = { date: '2026-11-23', recurrence: { kind: 'daily', days: [], end: { kind: 'count', count: 3 } } };
  assert.equal(countOccurrencesBefore(event, '2026-11-25'), 2);
  assert.equal(remainingCount(event, '2026-11-25'), 1);
  assert.equal(countOccurrencesBefore(event, '2026-11-30'), 3);
  event.recurrence.end = { kind: 'until', until: '2026-11-24' };
  assert.equal(countOccurrencesBefore(event, '2026-11-30'), 2);
  assert.equal(remainingCount(event, '2026-11-25'), null);
});
