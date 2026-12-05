/* ---------- Report Card helpers without the page (tests/web/report_model.test.js) ---------- */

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

/* "November 2026", read as a calendar date */
export function monthLabel(iso) {
  const [y, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/* The summary with its numbers lightly marked (x sessions, x minutes, x of x scheduled sessions).
   `escape` makes the text safe for HTML first; the numbers are then wrapped in <mark>. */
export function markNumbers(text, escape) {
  return escape(text).replace(/\d+(?:\.\d+)?/g, n => '<mark class="rc-num">' + n + '</mark>');
}

/* Trend Chart as one SVG string (no page needed, so the Guide can show it too).
   points: [{ day, overall, accuracy, ... }], key: the score drawn. viewBox 320 x 170. */
export function trendSvg(points, key, labels) {
  const pts = (points || []).filter(p => typeof p[key] === 'number');
  const W = 320, H = 170, L = 34, R = 10, Tp = 10, B = 34;
  const iw = W - L - R, ih = H - Tp - B;
  const x = i => L + (pts.length === 1 ? iw / 2 : (iw * i) / (pts.length - 1));
  const y = v => Tp + ih - (Math.max(0, Math.min(100, v)) / 100) * ih;
  let g = '';
  [0, 25, 50, 75, 100].forEach(v => {
    g += '<line class="rc-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '"/>' +
      '<text class="rc-tick" x="' + (L - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>';
  });
  const short = iso => { const [, m, d] = iso.split('-').map(Number); return d + '/' + m; };
  const every = Math.max(1, Math.ceil(pts.length / 5));
  pts.forEach((p, i) => {
    if (i % every === 0 || i === pts.length - 1) g += '<text class="rc-tick" x="' + x(i) + '" y="' + (H - B + 16) + '" text-anchor="middle">' + short(p.day) + '</text>';
  });
  if (pts.length > 1) g += '<polyline class="rc-line" points="' + pts.map((p, i) => x(i).toFixed(1) + ',' + y(p[key]).toFixed(1)).join(' ') + '"/>';
  pts.forEach((p, i) => { g += '<circle class="rc-dot" cx="' + x(i).toFixed(1) + '" cy="' + y(p[key]).toFixed(1) + '" r="3.5"><title>' + p.day + ': ' + p[key] + '</title></circle>'; });
  g += '<text class="rc-axis-t" x="' + (L + iw / 2) + '" y="' + (H - 4) + '" text-anchor="middle">' + labels.x + '</text>';
  g += '<text class="rc-axis-t" transform="rotate(-90)" x="' + -(Tp + ih / 2) + '" y="10" text-anchor="middle">' + labels.y + '</text>';
  return '<svg class="rc-trend-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + labels.aria + '">' + g + '</svg>';
}

/* Practice next as short keys (same rules as practice_keys in src/app/weekly/stats.py):
   { id, label, words } for missed words, else { id, label, value }. */
const PART_NAMES = { accuracy: 'Accuracy', fluency: 'Fluency and pacing', pronunciation: 'Clarity and intonation', semantic: 'Meaning match' };
const num1 = v => (v == null ? '' : String(Math.round(v * 10) / 10));
export function practiceKeys(stats, partGoodMin) {
  const st = stats || {}, wpm = st.wpm || {}, sch = st.schedule || {};
  return (st.practice_next || []).map(({ id }) => {
    if (id === 'missed_words') return { id, label: 'Words missed', words: (st.mistake_words || []).map(w => w.word) };
    if (id === 'slow_down' || id === 'speed_up') {
      const target = id === 'slow_down' ? wpm.high : wpm.low;
      return { id, label: id === 'slow_down' ? 'Slow down' : 'Push pace', value: num1(wpm.average) + ' → ' + target + ' wpm' };
    }
    if (id.startsWith('practice_')) {
      const part = id.slice(9), score = (st.scores || {})[part];
      return { id, label: PART_NAMES[part] || part, value: score == null ? '' : num1(score) + ' → ' + partGoodMin };
    }
    if (id === 'plan_week') {
      const planned = (sch.done || 0) + (sch.missed || 0);
      return { id, label: 'Plan your week', value: planned ? (sch.done || 0) + ' of ' + planned + ' kept' : '' };
    }
    return { id, label: 'Keep going', value: '' };
  });
}

/* Trend points from the session list, for a report saved before reports had a trend.
   sessions: [{ ts, sc: { overall, A, F, P, S } }]; from/to: 'YYYY-MM-DD' (local days, inclusive). */
export function trendFromSessions(sessions, from, to) {
  const key = ts => { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const days = new Map();
  (sessions || []).forEach(s => {
    const day = key(s.ts);
    if (day < from || day > to || !s.sc || s.sc.overall == null) return;
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(s.sc);
  });
  const avg = (list, k) => { const v = list.map(x => x[k]).filter(x => typeof x === 'number'); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null; };
  return [...days.keys()].sort().map(day => {
    const list = days.get(day);
    return { day, sessions: list.length, overall: avg(list, 'overall'), accuracy: avg(list, 'A'), fluency: avg(list, 'F'), pronunciation: avg(list, 'P'), semantic: avg(list, 'S') };
  });
}
