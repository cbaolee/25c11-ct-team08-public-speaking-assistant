export function countOccurrencesBefore(event, day) {
  const [y, m, d] = event.date.split('-').map(Number), cursor = new Date(y, m - 1, d), firstWeekday = cursor.getDay() || 7;
  let count = 0;
  while (true) {
    const key = `${String(cursor.getFullYear()).padStart(4, '0')}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
    const end = event.recurrence.end;
    if (key >= day || (end.kind === 'until' && key > end.until) || (end.kind === 'count' && count >= end.count)) return count;
    const weekday = cursor.getDay() || 7, kind = event.recurrence.kind;
    if (kind === 'daily' || (kind === 'none' && key === event.date) || (kind === 'weekly' && weekday === firstWeekday) || (kind === 'custom' && event.recurrence.days.includes(weekday))) count++;
    cursor.setDate(cursor.getDate() + 1);
  }
}
export function remainingCount(event, day) {
  return event.recurrence.end.kind === 'count' ? event.recurrence.end.count - countOccurrencesBefore(event, day) : null;
}
