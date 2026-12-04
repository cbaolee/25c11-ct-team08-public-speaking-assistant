/* ---------- Weekly link: /?weekly=<YYYY-MM-DD> from the Weekly Report Email ----------
   Same flow as the Check-in Deep Link (schedule_link.js): the page load moves the value to
   sessionStorage and removes it from the address, so it survives Log in; after Log in (and the
   Baseline Gate) auth_panel.js opens that report (weekly_card.js openWeeklyLink). */
const KEY = 'psa.weekly.deeplink';
export function parseWeeklyLink(search) {
  const value = new URLSearchParams(search).get('weekly');
  const match = value && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [y, m, d] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const real = date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  return real && date.getUTCDay() === 1 ? { week: value } : null;   // a report week starts on a Monday
}
export function stashWeeklyLink(location, history, storage) {
  const params = new URLSearchParams(location.search);
  if (!params.has('weekly')) return;
  const link = parseWeeklyLink(location.search);
  if (link) { try { storage.setItem(KEY, JSON.stringify(link)); } catch (_) {} }
  params.delete('weekly');
  const search = params.toString();
  history.replaceState(history.state, '', location.pathname + (search ? '?' + search : '') + location.hash);
}
export function takeWeeklyLink(storage) {
  try { const value = storage.getItem(KEY); storage.removeItem(KEY); return value ? JSON.parse(value) : null; } catch (_) { return null; }
}
