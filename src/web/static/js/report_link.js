/* ---------- Report link: /?weekly=<Monday> or /?monthly=<first day of a month> from the Weekly and
   Monthly Report Email ----------
   Same flow as the Check-in Deep Link (schedule_link.js): the page load moves the value to
   sessionStorage and removes it from the address, so it survives Log in; after Log in (and the
   Baseline Gate) auth_panel.js opens the corresponding report card on Home (report_card.js openReportLink). */
const KEY = 'psa.report.deeplink';
const KINDS = ['weekly', 'monthly'];
function realDate(value) {
  const match = value && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [y, m, d] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date : null;
}
/* { kind, start } or null. A weekly report starts on a Monday, a monthly one on day 1. */
export function parseReportLink(search) {
  const params = new URLSearchParams(search);
  for (const kind of KINDS) {
    const value = params.get(kind), date = realDate(value);
    if (!date) continue;
    if (kind === 'weekly' ? date.getUTCDay() === 1 : date.getUTCDate() === 1) return { kind, start: value };
  }
  return null;
}
export function stashReportLink(location, history, storage) {
  const params = new URLSearchParams(location.search);
  if (!KINDS.some(kind => params.has(kind))) return;
  const link = parseReportLink(location.search);
  if (link) { try { storage.setItem(KEY, JSON.stringify(link)); } catch (_) {} }
  KINDS.forEach(kind => params.delete(kind));
  const search = params.toString();
  history.replaceState(history.state, '', location.pathname + (search ? '?' + search : '') + location.hash);
}
export function takeReportLink(storage) {
  try { const value = storage.getItem(KEY); storage.removeItem(KEY); return value ? JSON.parse(value) : null; } catch (_) { return null; }
}
