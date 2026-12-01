import { act, renderHook } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import { usePushNotifications } from '../hooks/usePushNotifications';

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  addNotificationReceivedListener: () => ({ remove: jest.fn() }),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(),
  clearLastNotificationResponseAsync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('expo-device', () => ({ isDevice: false }));
jest.mock('../lib/supabase', () => ({ supabase: {} }));
jest.mock('../lib/streakNotification', () => ({ scheduleStreakReminder: jest.fn() }));

function tap(id: string, userId: string) {
  return { notification: { date: 111, request: { identifier: id, content: { data: { screen: 'LogWorkout', user_id: userId } } } } };
}

it.each([
  [{ screen: 'WeeklyRecap', week: '2026-12-14' }, 'Your weekly recap is ready 📊', '2026-12-14'],
  [{}, 'Your weekly recap is ready 📊', '2026-12-28'],
  [{}, 'League week complete', undefined],
])('opens only recap pushes for the week they represent', async (data, title, week) => {
  const nav = { isReady: () => true, navigate: jest.fn() };
  (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue({
    notification: { date: Date.UTC(2027, 0, 4, 8) / 1000, request: {
      identifier: 'weekly', content: { title, body: 'See how you did this week!', data },
    } },
  });
  renderHook(() => usePushNotifications('player', nav as never));
  await act(async () => {});
  if (week) expect(nav.navigate).toHaveBeenCalledWith('WeeklyRecap', { week });
  else expect(nav.navigate).not.toHaveBeenCalled();
});

it('opens a pending tap once after navigation is ready and cancels queued taps for the signed-out account', async () => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  try {
    const nav = { isReady: jest.fn().mockReturnValue(false), navigate: jest.fn() };
    const firstTap = tap('morning', 'player');
    (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue(firstTap);
    const hook = renderHook(({ userId }: { userId: string }) => usePushNotifications(userId, nav as never), { initialProps: { userId: 'player' } });
    await act(async () => {});
    const listener = (Notifications.addNotificationResponseReceivedListener as jest.Mock).mock.calls[0][0];
    nav.isReady.mockReturnValue(true);
    act(() => { jest.advanceTimersByTime(100); listener(firstTap); });
    expect(nav.navigate.mock.calls).toEqual([['LogWorkout']]);
    expect(Notifications.clearLastNotificationResponseAsync).toHaveBeenCalledTimes(1);
    nav.isReady.mockReturnValue(false);
    act(() => listener(tap('evening', 'player')));
    hook.rerender({ userId: 'other' });
    nav.isReady.mockReturnValue(true);
    await act(async () => { jest.advanceTimersByTime(200); });
    expect(nav.navigate).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});
