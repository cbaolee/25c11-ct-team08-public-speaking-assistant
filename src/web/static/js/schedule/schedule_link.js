const KEY = 'psa.schedule.deeplink';
export function parseCheckinLink(search) {
  const value = new URLSearchParams(search).get('checkin');
  const match = value && /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})@(\d{4}-\d{2}-\d{2})$/i.exec(value);
  if (!match) return null;
  const [y, m, d] = match[2].split('-').map(Number);
  const date = new Date(0); date.setUTCFullYear(y, m - 1, d); date.setUTCHours(0, 0, 0, 0);
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? { eventId: match[1], day: match[2] } : null;
}
export function stashCheckinLink(location, history, storage) {
  const params = new URLSearchParams(location.search);
  if (!params.has('checkin')) return;
  const link = parseCheckinLink(location.search);
  if (link) { try { storage.setItem(KEY, JSON.stringify(link)); } catch (_) {} }
  params.delete('checkin');
  const search = params.toString();
  history.replaceState(history.state, '', location.pathname + (search ? '?' + search : '') + location.hash);
}
export function takeCheckinLink(storage) {
  try { const value = storage.getItem(KEY); storage.removeItem(KEY); return value ? JSON.parse(value) : null; } catch (_) { return null; }
}
