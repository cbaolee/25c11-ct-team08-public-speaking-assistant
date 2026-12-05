'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const place = import('../../src/web/static/js/reload_place.js');

const store = () => { const m = new Map(); return { setItem: (k, v) => m.set(k, v), getItem: k => (m.has(k) ? m.get(k) : null), removeItem: k => m.delete(k) }; };
const user = { id: 'u1' };

test('a report is kept with its session and the scroll position', async () => {
  const { placeOf } = await place;
  assert.deepEqual(placeOf({ user, view: 'app', screen: 'report', from: 'home', currentSession: { id: 's9' } }, 512.4, 1000),
    { user: 'u1', screen: 'report', from: 'home', session: 's9', scroll: 512, at: 1000 });
  assert.equal(placeOf({ user, view: 'app', screen: 'report', currentSession: null }, 0, 1), null);
  assert.equal(placeOf({ user: null, view: 'landing', screen: 'home' }, 0, 1), null);
});

test('the place is used once, by the same user, soon after the reload', async () => {
  const { placeOf, savePlace, takePlace } = await place;
  const s = store();
  savePlace(s, placeOf({ user, view: 'app', screen: 'schedule' }, 40, 1000));
  assert.equal(takePlace(s, 'other', 2000), null);   // another user: dropped
  savePlace(s, placeOf({ user, view: 'app', screen: 'schedule' }, 40, 1000));
  assert.equal(takePlace(s, 'u1', 1000 + 11 * 60 * 1000), null);   // too old
  savePlace(s, placeOf({ user, view: 'app', screen: 'schedule' }, 40, 1000));
  assert.equal(takePlace(s, 'u1', 2000).screen, 'schedule');
  assert.equal(takePlace(s, 'u1', 2000), null);   // read once
});
