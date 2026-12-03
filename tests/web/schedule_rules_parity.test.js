import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addDays, parseDay, expandOccurrences, windowClosesAt, reminderAt, canEditSchedule,
  canEditDetails, occurrenceStatus, reminderState, seriesUntil, validateEvent } from '../../src/web/static/js/schedule/schedule_model.js';

import { remainingCount } from '../../src/web/static/js/schedule/schedule_store.js';

const cases = JSON.parse(readFileSync(new URL('../fixtures/schedule_cases.json', import.meta.url)));
for (const item of cases) for (const zoned of [false, true]) test(`${item.name} (${zoned ? 'event zone' : 'browser zone'})`, () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = zoned ? 'UTC' : item.event.timezone;
    const event = { ...item.event, created_at: Date.parse(item.event.schedule_set_at),
      details_edited_at: item.event.details_edited_at === null ? null : Date.parse(item.event.details_edited_at) };
    if (!zoned) delete event.timezone;
    const now = Date.parse(item.now);
    const done = Object.fromEntries(Object.entries(item.checkins || {}).map(([day, checkin]) => [
      `${event.id}@${day}`, { checkin_at: Date.parse(checkin.checkin_at), done_at: Date.parse(checkin.done_at) }
    ]));
    const occurrences = expandOccurrences([event], { from: parseDay(item.range.from), to: addDays(parseDay(item.range.to), 1) }, done);
    assert.equal(occurrences.length, item.expect.occurrences.length);
    occurrences.forEach((occ, i) => {
      const expected = item.expect.occurrences[i];
      assert.equal(occ.day, expected.day);
      assert.equal(occ.start, Date.parse(expected.start));
      assert.equal(windowClosesAt(occ), Date.parse(expected.window_closes_at));
      assert.equal(reminderAt(occ), Date.parse(expected.reminder_at));
      assert.equal(canEditSchedule(occ, now), expected.can_edit_schedule);
      assert.equal(canEditDetails(occ, now), expected.can_edit_details);
      assert.equal(occurrenceStatus(occ, now), expected.status);
      assert.equal(reminderState(occ, event, now), expected.reminder_state);
    });
    assert.equal(seriesUntil(event), item.expect.series_until);
    if (item.expect.remaining_count) assert.equal(remainingCount(event, item.expect.remaining_count.day), item.expect.remaining_count.value);
    assert.deepEqual(validateEvent(event, now).errors, item.expect.validate);
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});
