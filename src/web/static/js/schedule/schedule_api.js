import { api, readJson } from '../api.js';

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
const occurrenceUrl = (id, day) => `/api/schedule/events/${encodeURIComponent(id)}/occurrences/${encodeURIComponent(day)}`;
export const loadRange = (fromDay, toDay) => request(`/api/schedule?from=${encodeURIComponent(fromDay)}&to=${encodeURIComponent(toDay)}`);
export const createEvent = input => request('/api/schedule/events', { method: 'POST', json: input });
export const editOccurrence = (id, day, changes) => request(occurrenceUrl(id, day), { method: 'PATCH', json: changes });
export const deleteFromOccurrence = (id, day) => request(occurrenceUrl(id, day), { method: 'DELETE' });
export const checkIn = (event_id, day) => request('/api/schedule/checkins', { method: 'POST', json: { event_id, day } });
export const complete = (id, day, session_id) => request(`/api/schedule/checkins/${encodeURIComponent(id)}/${encodeURIComponent(day)}/complete`, { method: 'POST', json: { session_id } });
