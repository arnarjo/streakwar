import { displayStreak } from '../lib/streakFreeze';
import type { UserStreak } from '../types/database';

const streak: UserStreak = {
  user_id: 'runner', current_streak: 10, longest_streak: 20,
  last_active_date: '2026-06-02', updated_at: '2026-06-02T12:00:00Z',
};

it('keeps an active streak through the following local day', () => {
  expect(displayStreak(streak, new Date(2026, 5, 3, 23, 59))).toBe(streak);
});

it('shows a broken streak from local midnight while preserving the stored count for recovery', () => {
  expect(displayStreak(streak, new Date(2026, 5, 4, 0, 0))).toEqual({ ...streak, current_streak: 0 });
  expect(streak.current_streak).toBe(10);
});
