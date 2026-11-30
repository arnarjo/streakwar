import { startOfWeek } from 'date-fns';

// Weekly league memberships are assigned by the Monday date in UTC.
export function leagueWeek(date = new Date()) {
  const elapsedDays = (date.getUTCDay() + 6) % 7;
  const monday = new Date(date);
  monday.setUTCDate(monday.getUTCDate() - elapsedDays);
  return { start: monday.toISOString().slice(0, 10), daysLeft: 7 - elapsedDays };
}

export function startOfLocalWeek(date = new Date()): Date {
  return startOfWeek(date, { weekStartsOn: 1 });
}

/** Returns a Date as a local YYYY-MM-DD string, avoiding UTC offset drift. */
export function toLocalDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}
