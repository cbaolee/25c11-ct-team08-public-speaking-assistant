import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.setInterval = () => 0;
globalThis.window = { addEventListener() {} };
globalThis.MutationObserver = class { observe() {} };
globalThis.document = { addEventListener() {}, getElementById() { return { addEventListener() {} }; }, querySelector() { return null; }, querySelectorAll() { return []; } };
const { createScheduleCache, clearScheduleCache, cacheEpoch } = await import('../../src/web/static/js/schedule/schedule_data.js');

test('clearing the schedule cache advances its epoch', () => {
  const before = cacheEpoch();
  clearScheduleCache();
  assert.equal(cacheEpoch(), before + 1);
});

const response = (events = [], checkins = [], reminders = []) => ({ ok: true, data: { events, checkins, reminders } });
const event = id => ({ id, date: '2026-01-01', recurrence: { kind: 'daily', days: [], end: { kind: 'never' } }, schedule_set_at: '2026-01-01T00:00:00Z', details_edited_at: null });

test('loads only missing ranges, in inclusive chunks', async () => {
  const calls = [], cache = createScheduleCache(async (a, b) => { calls.push([a, b]); return response(); });
  assert.equal((await cache.ensureRange('2026-01-01', '2026-03-10')).ok, true);
  assert.deepEqual(calls, [['2026-01-01', '2026-03-03'], ['2026-03-04', '2026-03-10']]);
  await cache.ensureRange('2026-02-01', '2026-03-12');
  assert.deepEqual(calls.at(-1), ['2026-03-11', '2026-03-12']);
});

test('refresh replaces overlapping records and preserves other days', async () => {
  let data = response([event('a')], [{ event_id: 'a', occ_day: '2026-01-05', checkin_at: '2026-01-05T00:00:00Z', done_at: null }], [{ event_id: 'a', occ_day: '2026-01-05', status: 'sent', sent_at: '2026-01-05T00:00:00Z' }]);
  const cache = createScheduleCache(async () => data);
  await cache.ensureRange('2026-01-01', '2026-01-10');
  assert.equal(cache.getSchedule().reminders['a@2026-01-05'].sent_at, Date.parse('2026-01-05T00:00:00Z'));
  cache.invalidate(); data = response();
  await cache.ensureRange('2026-01-01', '2026-01-10');
  assert.deepEqual(cache.getSchedule(), { events: [], done: {}, reminders: {} });
});

test('failed and invalidated requests do not populate cache', async () => {
  let resolve;
  const cache = createScheduleCache(() => new Promise(r => { resolve = r; }));
  const pending = cache.ensureRange('2026-01-01', '2026-01-01');
  cache.invalidate(); resolve(response([event('a')]));
  assert.equal((await pending).code, 'stale');
  assert.deepEqual(cache.getSchedule().events, []);
  const failure = createScheduleCache(async () => ({ ok: false, code: 'network' }));
  assert.equal((await failure.ensureRange('2026-01-01', '2026-01-01')).code, 'network');
});
