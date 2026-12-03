'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const recoveryModule = import('../../src/web/static/js/practice_recovery.js');

test('recovery tab keeps a valid picker tab', async () => {
  const { recoveryTab } = await recoveryModule;
  for (const tab of ['mine', 'sample', 'own']) assert.equal(recoveryTab({ tab }), tab);
});

test('recovery tab falls back to mine for old or invalid records', async () => {
  const { recoveryTab } = await recoveryModule;
  for (const tab of [undefined, null, '', 'studio', '__proto__']) assert.equal(recoveryTab({ tab }), 'mine');
});

test('recovery text rebuilds the picked script, title included', async () => {
  const { recoveryText } = await recoveryModule;
  const txt = { text: 'Hello there.', id: null, title: 'Sample · Text 1', short: 'Text 1', topic: null };
  assert.deepEqual(recoveryText({ txt }), txt);
});

test('recovery text of an old record uses the short name as its title', async () => {
  const { recoveryText } = await recoveryModule;
  assert.deepEqual(recoveryText({ txt: { text: 'Hello.', id: 'abc', short: 'My talk', topic: null } }),
    { id: 'abc', title: 'My talk', short: 'My talk', text: 'Hello.', topic: null });
});
