'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const recoveryModule = import('../../src/web/static/js/practice_recovery.js');

test('a refused audio file is not retriable', async () => {
  const { isNonRetriableEvalError } = await recoveryModule;
  for (const code of ['too_long', 'too_large', 'no_audio_stream', 'unsupported_format', 'corrupt']) {
    assert.equal(isNonRetriableEvalError(code), true, code);
  }
});

test('failures that are not the fault of the audio, and missing codes, keep the recording', async () => {
  const { isNonRetriableEvalError } = await recoveryModule;
  for (const code of [undefined, null, '', 'script_not_found', 'invalid_script_id', 'script_empty', 'script_too_long', 'stt_unavailable', 'rate_limited', 'baseline_required', 'baseline_unavailable', 'script_storage_unavailable', 'consent_required', 'evaluation_failed', 'job_not_found']) {
    assert.equal(isNonRetriableEvalError(code), false, String(code));
  }
});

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

test('recovery text preserves the practice script type', async () => {
  const { recoveryText } = await recoveryModule;
  assert.equal(recoveryText({ txt: { text: 'Hello.', scriptKind: 'ai' } }).scriptKind, 'ai');
});
