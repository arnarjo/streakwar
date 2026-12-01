import { leagueWeek, startOfLocalWeek, toLocalDate } from '../lib/dateUtils';

it('counts Sunday as the last league day and switches memberships at Monday midnight UTC', () => {
  expect(leagueWeek(new Date('2026-11-23T01:59:00+02:00'))).toEqual({ start: '2026-11-16', daysLeft: 1 });
  expect(leagueWeek(new Date('2026-11-22T19:00:00-05:00'))).toEqual({ start: '2026-11-23', daysLeft: 7 });
});

it('uses the local calendar Monday for Sunday and Monday', () => {
  const sunday = new Date(2026, 10, 22, 23, 30);
  const monday = new Date(2026, 10, 23, 0, 30);

  expect(toLocalDate(startOfLocalWeek(sunday))).toBe('2026-11-16');
  expect(toLocalDate(startOfLocalWeek(monday))).toBe('2026-11-23');
  expect(startOfLocalWeek(monday).getHours()).toBe(0);
});
