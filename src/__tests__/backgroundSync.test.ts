import AsyncStorage from '@react-native-async-storage/async-storage';
import { defineTask, getRegisteredTasksAsync, unregisterTaskAsync } from 'expo-task-manager';
import { registerTaskAsync } from 'expo-background-task';
import { DeviceEventEmitter } from 'react-native';
import { NATIVE_ACTIVITY_SYNCED } from '../lib/dailyStreak';
import { pollHealthConnect } from '../lib/healthConnect';
import { supabase } from '../lib/supabase';
import { registerBackgroundSync, syncHealthConnectOnOpen } from '../lib/backgroundSync';
import { syncStrava } from '../lib/strava';

jest.mock('react-native', () => ({
  DeviceEventEmitter: { emit: jest.fn() },
  Platform: { OS: 'android', select: (choices: { android: string }) => choices.android },
}));
jest.mock('expo-task-manager', () => ({
  defineTask: jest.fn(),
  getRegisteredTasksAsync: jest.fn(),
  unregisterTaskAsync: jest.fn(),
}));
jest.mock('expo-background-task', () => ({
  BackgroundTaskResult: { Success: 1, Failed: 2 },
  BackgroundTaskStatus: { Restricted: 1, Available: 2 },
  getStatusAsync: jest.fn().mockResolvedValue(2),
  registerTaskAsync: jest.fn(),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn() }));
jest.mock('../lib/healthConnect', () => ({ pollHealthConnect: jest.fn() }));
jest.mock('../lib/healthKit', () => ({}));
jest.mock('../lib/strava', () => ({ syncStrava: jest.fn() }));
jest.mock('../lib/supabase', () => ({
  supabase: { from: jest.fn(), auth: { getSession: jest.fn() } },
}));

const runBackgroundSync = (defineTask as jest.Mock).mock.calls[0][1] as () => Promise<number>;
const getSession = supabase.auth.getSession as jest.Mock;
const from = supabase.from as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  (AsyncStorage.getItem as jest.Mock).mockResolvedValue('user-1');
  (syncStrava as jest.Mock).mockResolvedValue('skipped');
});

it('moves a task left by expo-background-fetch over to expo-background-task', async () => {
  (getRegisteredTasksAsync as jest.Mock).mockResolvedValue([{ taskName: 'streakwar-health-sync', taskType: 'backgroundFetch' }]);
  await registerBackgroundSync();
  expect(unregisterTaskAsync).toHaveBeenCalledWith('streakwar-health-sync');
  expect(registerTaskAsync).toHaveBeenCalledWith('streakwar-health-sync', { minimumInterval: 15 });
});

it('keeps an already moved task and still registers when the task list fails', async () => {
  (getRegisteredTasksAsync as jest.Mock).mockResolvedValue([{ taskName: 'streakwar-health-sync', taskType: 'expo-background-task' }]);
  await registerBackgroundSync();
  expect(unregisterTaskAsync).not.toHaveBeenCalled();

  (getRegisteredTasksAsync as jest.Mock).mockRejectedValue(new Error('native'));
  await registerBackgroundSync();
  expect(registerTaskAsync).toHaveBeenCalledTimes(2);
});

it('does not read a device when the stored account and session disagree', async () => {
  getSession.mockResolvedValue({ data: { session: { user: { id: 'user-2' } } } });

  expect(await runBackgroundSync()).toBe(2);
  expect(from).not.toHaveBeenCalled();
  expect(pollHealthConnect).not.toHaveBeenCalled();
});

it('does not read from Health Connect after the account disconnects it', async () => {
  getSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: { is_active: false }, error: null }),
  };
  from.mockReturnValue(query);

  expect(await runBackgroundSync()).toBe(1);
  expect(query.eq.mock.calls).toEqual([['user_id', 'user-1'], ['provider', 'health_connect']]);
  expect(pollHealthConnect).not.toHaveBeenCalled();
});

it('syncs Strava in the background without requiring Health Connect', async () => {
  getSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
  from.mockReturnValue({
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
  });
  (syncStrava as jest.Mock).mockResolvedValue('synced');
  expect(await runBackgroundSync()).toBe(1);
  expect(syncStrava).toHaveBeenCalledWith('user-1');
  expect(pollHealthConnect).not.toHaveBeenCalled();
});

it('preserves the last successful sync time if Health Connect fails', async () => {
  getSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: { is_active: true }, error: null }),
    update: jest.fn(),
  };
  from.mockReturnValue(query);
  (pollHealthConnect as jest.Mock).mockResolvedValue(null);
  expect(await runBackgroundSync()).toBe(2);
  expect(query.update).not.toHaveBeenCalled();
});

it('syncs a connected account on opening the app and records a successful check with no new activities', async () => {
  getSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
  const enabled = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: { is_active: true }, error: null }),
  };
  const update = jest.fn().mockReturnThis();
  const timestamp = { update, eq: jest.fn().mockReturnThis(), error: null };
  from.mockReset().mockReturnValueOnce(enabled).mockReturnValueOnce(timestamp);
  (pollHealthConnect as jest.Mock).mockResolvedValue(0);
  await syncHealthConnectOnOpen('user-1');
  expect(pollHealthConnect).toHaveBeenCalledWith('user-1');
  expect(update).toHaveBeenCalledWith({ last_synced_at: expect.any(String) });
  expect(timestamp.eq).toHaveBeenCalledWith('is_active', true);
  expect(DeviceEventEmitter.emit).toHaveBeenCalledWith(NATIVE_ACTIVITY_SYNCED, 'user-1');
});

it('skips foreground reads after disconnect or account changes', async () => {
  getSession.mockResolvedValue({ data: { session: { user: { id: 'user-2' } } } });
  const enabled = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn()
      .mockResolvedValueOnce({ data: { is_active: false }, error: null })
      .mockResolvedValueOnce({ data: { is_active: true }, error: null }),
  };
  from.mockReset().mockReturnValue(enabled);
  await syncHealthConnectOnOpen('user-1');
  expect(getSession).not.toHaveBeenCalled();
  await syncHealthConnectOnOpen('user-1');
  expect(pollHealthConnect).not.toHaveBeenCalled();
});
