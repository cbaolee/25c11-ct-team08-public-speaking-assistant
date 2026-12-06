import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.setInterval = () => 0;
globalThis.window = { addEventListener() {} };
globalThis.MutationObserver = class { observe() {} };
globalThis.document = { addEventListener() {}, getElementById() { return { addEventListener() {} }; }, querySelector() { return null; }, querySelectorAll() { return []; } };
const { fromServerEvent, toServerPayload, changedFields, checkinsToDone, loadRange, createEvent, editOccurrence } = await import('../../src/web/static/js/schedule/schedule_api.js');
const { S } = await import('../../src/web/static/js/state.js');
S.user = { id: 'u1' };   // writes go through the outbox, which needs a signed-in user

const payload = { date: '2027-01-01', time: '10:00', all_day: false, timezone: 'UTC', duration_min: 10, category: 'any', color: 'lime', script: { kind: 'free' }, note: '', recurrence: { kind: 'none', days: [], end: { kind: 'never' } } };
test('server mapping and changed fields', () => {
  const event = fromServerEvent({ ...payload, id: 'x', schedule_set_at: '2026-01-01T00:00:00Z', details_edited_at: null });
  assert.deepEqual(toServerPayload(event, event.timezone), payload);
  assert.deepEqual(changedFields(event, { ...event, note: 'new' }), { note: 'new' });
  assert.deepEqual(changedFields(event, { ...event, all_day: true, time: null }), { time: null, all_day: true });
  assert.deepEqual(checkinsToDone([{ event_id: 'x', occ_day: '2027-01-01', checkin_at: '2027-01-01T10:00:00Z', done_at: null, session_id: null }]), { 'x@2027-01-01': { checkin_at: Date.parse('2027-01-01T10:00:00Z'), done_at: null, session_id: null } });
});
test('API returns server errors and network errors', async () => {
  const old = globalThis.fetch;
  try {
    let headers = null;
    globalThis.fetch = async (url, opts) => { headers = opts.headers; return new Response(JSON.stringify({ error_code: 'validation_failed', message: 'Invalid', fields: { start: 'past' } }), { status: 422 }); };
    assert.deepEqual(await createEvent(payload), { ok: false, status: 422, code: 'validation_failed', fields: { start: 'past' }, message: 'Invalid' });
    assert.match(headers['Idempotency-Key'], /^[A-Za-z0-9_-]{8,100}$/);
    globalThis.fetch = async (url, opts) => { headers = opts.headers; return new Response(JSON.stringify({ error_code: 'version_conflict', message: 'x', latest: { id: 'x', version: 3 } }), { status: 409 }); };
    const conflict = await editOccurrence('x', '2027-01-01', { note: 'n' }, 2);
    assert.equal(headers['If-Match'], '"2"');
    assert.equal(conflict.code, 'version_conflict');
    assert.deepEqual(conflict.latest, { id: 'x', version: 3 });
    globalThis.fetch = async () => { throw new Error('offline'); };
    assert.equal((await loadRange('2027-01-01', '2027-01-02')).code, 'network');
  } finally { globalThis.fetch = old; }
});







