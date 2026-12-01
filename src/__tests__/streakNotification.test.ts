import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { scheduleStreakReminder } from '../lib/streakNotification';
import { supabase } from '../lib/supabase';

jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn() }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn().mockResolvedValue(undefined),
  getAllScheduledNotificationsAsync: jest.fn().mockResolvedValue([]),
  SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date' },
}));
jest.mock('../lib/supabase', () => ({ supabase: { auth: { getSession: jest.fn() } } }));

beforeEach(() => jest.clearAllMocks());

it('leaves reminders off when scheduling is requested after the user opts out', async () => {
  (AsyncStorage.getItem as jest.Mock).mockResolvedValue(JSON.stringify({ streakReminder: false }));
  await scheduleStreakReminder('user-1', 4);
  expect(AsyncStorage.getItem).toHaveBeenCalledWith('notif_prefs_user-1');
  expect(Notifications.getPermissionsAsync).not.toHaveBeenCalled();
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
});

it('does not schedule reminders for a previous account after signing out', async () => {
  (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
  (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: null } });
  await scheduleStreakReminder('user-1', 4);
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
});

it('only uses the confirmed streak in tonight’s reminder, not in future daily reminders', async () => {
  jest.useFakeTimers({ now: new Date(2026, 10, 22, 10) });
  try {
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: { user: { id: 'player' } } } });
    (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'granted' });
    await scheduleStreakReminder('player', 7, '2026-11-21', 'Arnar');
    const schedules = (Notifications.scheduleNotificationAsync as jest.Mock).mock.calls.map(([notification]) => notification);
    const [tonight] = schedules.filter(n => n.identifier.endsWith('2026-11-22'));
    expect(tonight.content.body).toContain('7-day streak');
    expect(schedules).toHaveLength(8);
    for (const n of schedules) {
      expect(n.content.data.user_id).toBe('player');
      if (n !== tonight) expect(n.content.title + n.content.body).not.toMatch(/\d-day|Day \d/);
    }
  } finally { jest.useRealTimers(); }
});
