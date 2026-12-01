import * as WebBrowser from 'expo-web-browser';
import { DeviceEventEmitter } from 'react-native';
import { connectStrava, disconnectStrava, syncStrava } from '../lib/strava';
import { NATIVE_ACTIVITY_SYNCED } from '../lib/dailyStreak';
import { supabase } from '../lib/supabase';

jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('../lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn() }, functions: { invoke: jest.fn() }, from: jest.fn() },
}));

const invoke = supabase.functions.invoke as jest.Mock;
const openBrowser = WebBrowser.openAuthSessionAsync as jest.Mock;
const getSession = supabase.auth.getSession as jest.Mock;
const from = supabase.from as jest.Mock;
const state = 'opaque-test-state';
const authorizeUrl = 'https://www.strava.com/oauth/authorize?state=' + state;
const stravaEnabled = process.env.EXPO_PUBLIC_DIRECT_STRAVA_ENABLED;

beforeEach(() => {
  jest.resetAllMocks();
  process.env.EXPO_PUBLIC_DIRECT_STRAVA_ENABLED = 'true';
  getSession.mockResolvedValue({ data: { session: { user: { id: 'owner' } } } });
});

afterEach(() => {
  if (stravaEnabled === undefined) delete process.env.EXPO_PUBLIC_DIRECT_STRAVA_ENABLED;
  else process.env.EXPO_PUBLIC_DIRECT_STRAVA_ENABLED = stravaEnabled;
});

it('uses signed state to finish the new authorization in the app', async () => {
  invoke.mockResolvedValueOnce({ data: { url: authorizeUrl, state } })
    .mockResolvedValueOnce({ data: { status: 'connected' } });
  openBrowser.mockResolvedValue({ type: 'success',
    url: `streakwar://strava-auth?state=${state}&ticket=test-ticket` });
  await expect(connectStrava()).resolves.toBe('connected');
  expect(openBrowser).toHaveBeenCalledWith(authorizeUrl, 'streakwar://strava-auth');
  expect(invoke).toHaveBeenNthCalledWith(2, 'strava-sync', {
    body: { action: 'exchange', state, ticket: 'test-ticket' },
  });
});

it('rejects a return from a different authorization attempt before exchanging its code', async () => {
  invoke.mockResolvedValue({ data: { url: authorizeUrl, state } });
  openBrowser.mockResolvedValue({ type: 'success',
    url: 'streakwar://strava-auth?state=old-state&ticket=test-ticket' });
  await expect(connectStrava()).resolves.toBe('failed');
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('notifies the owner when a connected account finishes syncing', async () => {
  const query = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: { is_active: true } }) };
  from.mockReturnValue(query);
  invoke.mockResolvedValue({ data: { status: 'synced' } });
  const notified = jest.fn();
  const listener = DeviceEventEmitter.addListener(NATIVE_ACTIVITY_SYNCED, notified);
  try {
    await expect(syncStrava('owner')).resolves.toBe('synced');
    expect(query.eq.mock.calls).toEqual([['user_id', 'owner'], ['provider', 'strava']]);
    expect(invoke).toHaveBeenCalledWith('strava-sync', { body: { action: 'sync' } });
    expect(notified).toHaveBeenCalledWith('owner');
  } finally {
    listener.remove();
  }
});

it('skips a sync for a previous account', async () => {
  await expect(syncStrava('previous')).resolves.toBe('skipped');
  expect(from).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
});

it('skips direct Strava sync when the release backend is disabled', async () => {
  process.env.EXPO_PUBLIC_DIRECT_STRAVA_ENABLED = 'false';
  await expect(syncStrava('owner')).resolves.toBe('skipped');
  expect(getSession).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
});

it('disconnects and removes imports through the server', async () => {
  invoke.mockResolvedValue({ data: { status: 'disconnected' } });
  await expect(disconnectStrava('owner')).resolves.toBe(true);
  expect(invoke).toHaveBeenCalledWith('strava-sync', { body: { action: 'disconnect' } });
  expect(from).not.toHaveBeenCalled();
});
