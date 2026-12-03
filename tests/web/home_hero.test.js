'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { displayRound } = require('../../src/web/static/js/evaluate_client.js');
const statsModule = import('../../src/web/static/js/home_stats.js');

test('heroCta passes the weakest area in lower case', async () => {
  const { heroCta } = await statsModule;
  assert.deepEqual(heroCta({ area: 'Pace' }), { key: 'home.ctaFocus', vars: { area: 'pace' } });
});

test('heroCta keeps the default label when there is no advice', async () => {
  const { heroCta } = await statsModule;
  assert.deepEqual(heroCta([][0]), { key: 'home.ctaFocus', vars: {} });
});

// The score caption takes min and max of the overall scores: with none they are +/-Infinity.
test('score range of no overall scores is not shown as Infinity', () => {
  assert.equal(displayRound(Math.min.apply(null, [])), null);   // null is drawn as N/A
  assert.equal(displayRound(Math.max.apply(null, [])), null);
});
