import { loadRange, fromServerEvent, checkinsToDone } from './schedule_api.js';
import { seriesUntil } from './schedule_model.js';
import { S } from '../state.js';

// The API range limit is inclusive (ADR-016, range_max_days).
const RANGE_MAX_DAYS = 62;
const shift = (day, n) => {
  const value = new Date(`${day}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + n);
  return value.toISOString().slice(0, 10);
};
const empty = () => ({ events: new Map(), done: {}, reminders: {}, loaded: [] });

export function mergeRange(cache, from, to, data) {
  const events = new Map(cache.events);
  const received = new Set(data.events.map(event => event.id));
  for (const [id, event] of events) {
    const until = seriesUntil(event);
    if (!received.has(id) && event.date <= to && (!until || until >= from)) events.delete(id);
  }
  for (const event of data.events) events.set(event.id, fromServerEvent(event));
  const outside = ([key]) => { const day = key.slice(key.lastIndexOf('@') + 1); return day < from || day > to; };
  const done = { ...Object.fromEntries(Object.entries(cache.done).filter(outside)), ...checkinsToDone(data.checkins) };
  const reminders = Object.fromEntries(Object.entries(cache.reminders).filter(outside));
  for (const row of data.reminders) reminders[`${row.event_id}@${row.occ_day}`] = { status: row.status, sent_at: row.sent_at == null ? null : Date.parse(row.sent_at) };
  return { events, done, reminders, loaded: [...cache.loaded, [from, to]] };
}

export function createScheduleCache(loader = loadRange) {
  let cache = empty(), generation = 0;
  return {
    getSchedule: () => ({ events: [...cache.events.values()], done: cache.done, reminders: cache.reminders }),
    invalidate: () => { generation++; cache = { ...cache, loaded: [] }; },
    clear: () => { generation++; cache = empty(); },
    async ensureRange(from, to) {
      const token = generation;
      // The days not loaded yet, cut into pieces of at most RANGE_MAX_DAYS (the server's limit)
      const pieces = [];
      let cursor = from;
      while (cursor <= to) {
        const covered = cache.loaded.filter(([a, b]) => a <= cursor && b >= cursor).sort((a, b) => b[1].localeCompare(a[1]))[0];
        if (covered) { cursor = shift(covered[1], 1); continue; }
        let end = shift(cursor, RANGE_MAX_DAYS - 1);
        if (end > to) end = to;
        for (const [a] of cache.loaded) if (a > cursor && a <= end) end = shift(a, -1);
        pieces.push([cursor, end]);
        cursor = shift(end, 1);
      }
      // All pieces at once: the Today Panel needs 63 days, one more than one request may ask for
      const results = await Promise.all(pieces.map(([a, b]) => loader(a, b)));
      if (token !== generation) return { ok: false, code: 'stale' };
      const failed = results.find(result => !result.ok);
      if (failed) return { ok: false, code: failed.code, status: failed.status };
      pieces.forEach(([a, b], i) => { cache = mergeRange(cache, a, b, results[i].data); });
      return { ok: true };
    },
  };
}

let epoch = 0;
export const cacheEpoch = () => epoch;
const caches = new Map(), cleaned = new Set();
function current() {
  const id = S.user?.id;
  if (!caches.has(id)) caches.set(id, createScheduleCache());
  return caches.get(id);
}
export function ensureRange(from, to) {
  const id = S.user?.id;
  if (id && !cleaned.has(id)) {
    cleaned.add(id);
    try { globalThis.localStorage?.removeItem('psa.schedule.v1.' + id); } catch (_) { /* Storage can be unavailable. */ }
  }
  return current().ensureRange(from, to);
}
export function invalidate() { current().invalidate(); }
export function clearScheduleCache() { epoch++; for (const cache of caches.values()) cache.clear(); caches.clear(); }
export function getSchedule() { return current().getSchedule(); }
