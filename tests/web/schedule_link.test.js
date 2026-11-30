'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const link = import('../../src/web/static/js/schedule/schedule_link.js');
const id = '12345678-1234-1234-1234-123456789abc';
test('parses valid links and rejects invalid IDs and dates', async () => {
  const { parseCheckinLink } = await link;
  assert.deepEqual(parseCheckinLink(`?checkin=${id}@2026-02-28`), { eventId: id, day: '2026-02-28' });
  assert.equal(parseCheckinLink('?checkin=bad@2026-02-28'), null);
  assert.equal(parseCheckinLink(`?checkin=${id}@2026-02-30`), null);
  assert.equal(parseCheckinLink('?other=1'), null);
});
test('stashes and consumes a link while preserving other URL parts', async () => {
  const { stashCheckinLink, takeCheckinLink } = await link;
  const values = new Map(), storage = { setItem: (k, v) => values.set(k, v), getItem: k => values.get(k), removeItem: k => values.delete(k) };
  let url; const history = { state: null, replaceState: (_, __, value) => { url = value; } };
  stashCheckinLink({ pathname: '/', search: `?a=1&checkin=${id}@2026-02-28&b=2`, hash: '#x' }, history, storage);
  assert.equal(url, '/?a=1&b=2#x');
  assert.deepEqual(takeCheckinLink(storage), { eventId: id, day: '2026-02-28' });
  assert.equal(takeCheckinLink(storage), null);
  stashCheckinLink({ pathname: '/', search: '?checkin=bad&x=1', hash: '' }, history, storage);
  assert.equal(url, '/?x=1');
});
