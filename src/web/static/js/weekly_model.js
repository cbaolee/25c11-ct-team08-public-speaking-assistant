/* ---------- Weekly Report helpers without the page (tests/web/weekly_model.test.js) ---------- */

/* "23 Nov" (or "Mon 30 Nov") in English, read as a calendar date: no time zone shift */
export function dayLabel(iso, withWeekday) {
  const [y, m, d] = iso.split('-').map(Number);
  const opts = { day: 'numeric', month: 'short', timeZone: 'UTC' };
  if (withWeekday) opts.weekday = 'short';
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', opts);
}

/* Start of a plan session as a time stamp. Its date and time are wall time in `timezone`. */
export function planItemStart(item, timezone) {
  const [y, m, d] = item.date.split('-').map(Number), [hh, mm] = item.time.split(':').map(Number);
  const asUtc = Date.UTC(y, m - 1, d, hh, mm);
  const offset = at => {   // how far the zone's wall clock is ahead of UTC at that moment
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(at));
    const get = type => Number(parts.find(p => p.type === type).value);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute')) - at;
  };
  const first = asUtc - offset(asUtc);
  return asUtc - offset(first);   // second pass: right across a clock change
}

/* The plan sessions that have not started at `now` (only these can go into Schedule) */
export function upcomingItems(plan, now) {
  if (!plan || !Array.isArray(plan.items)) return [];
  return plan.items.filter(item => planItemStart(item, plan.timezone) > now);
}
