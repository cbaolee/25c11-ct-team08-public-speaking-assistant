import { api, readJson } from '../api.js';
import { syncWrite } from '../sync.js';

const fields = ['date', 'time', 'all_day', 'duration_min', 'category', 'color', 'script', 'note', 'recurrence'];
export function fromServerEvent(event) {
  const { schedule_set_at, ...rest } = event;
  return { ...rest, created_at: Date.parse(schedule_set_at), details_edited_at: event.details_edited_at == null ? null : Date.parse(event.details_edited_at) };
}
export function toServerPayload(input, timezone) {
  return { ...Object.fromEntries(fields.map(key => [key, input[key]])), timezone };
}
export function changedFields(storedEvent, input) {
  const changes = Object.fromEntries(fields.filter(key => input[key] !== undefined && JSON.stringify(input[key]) !== JSON.stringify(storedEvent[key])).map(key => [key, input[key]]));
  if (changes.all_day === true) changes.time = null;
  return changes;
}
export function checkinsToDone(checkins) {
  return Object.fromEntries(checkins.map(row => [`${row.event_id}@${row.occ_day}`, { checkin_at: Date.parse(row.checkin_at), done_at: row.done_at == null ? null : Date.parse(row.done_at), session_id: row.session_id }]));
}
async function request(url, options) {
  try {
    const response = await api(url, options);
    if (response.status === 204) return { ok: true, data: null };
    const { ok, status, j } = await readJson(response);
    return ok ? { ok: true, data: j } : { ok: false, status, code: j?.error_code, fields: j?.fields, message: j?.message };
  } catch (e) { return { ok: false, status: 0, code: 'network', fields: undefined, message: '' }; }
}
/* Writes go through the outbox (sync.js): one Idempotency-Key, retried when the network or the
   server fails for a moment, If-Match when the event's version is known. The screen still waits
   for the answer: the server computes splits and locks that the screen then shows. */
async function write(url, method, json, version) {
  const result = await syncWrite({ method, url, body: json, ifMatch: version });
  if (result.cancelled) return { ok: false, status: 0, code: 'network', fields: undefined, message: '' };
  const j = result.json;
  if (result.ok) return { ok: true, data: result.status === 204 ? null : j };
  const failed = { ok: false, status: result.status, code: j?.error_code, fields: j?.fields, message: j?.message };
  if (result.conflict) failed.latest = result.latest;   // 409 version_conflict: the event as stored now
  return failed;
}
const occurrenceUrl = (id, day) => `/api/schedule/events/${encodeURIComponent(id)}/occurrences/${encodeURIComponent(day)}`;
export const loadRange = (fromDay, toDay) => request(`/api/schedule?from=${encodeURIComponent(fromDay)}&to=${encodeURIComponent(toDay)}`);
export const createEvent = input => write('/api/schedule/events', 'POST', input);
export const editOccurrence = (id, day, changes, version) => write(occurrenceUrl(id, day), 'PATCH', changes, version);
export const deleteFromOccurrence = (id, day) => write(occurrenceUrl(id, day), 'DELETE');
export const checkIn = (event_id, day) => write('/api/schedule/checkins', 'POST', { event_id, day });
export const complete = (id, day, session_id) => write(`/api/schedule/checkins/${encodeURIComponent(id)}/${encodeURIComponent(day)}/complete`, 'POST', { session_id });
export const autoComplete = session_id => write('/api/schedule/auto-complete', 'POST', { session_id });
