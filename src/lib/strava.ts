import * as WebBrowser from 'expo-web-browser';
import { DeviceEventEmitter } from 'react-native';
import { NATIVE_ACTIVITY_SYNCED } from './dailyStreak';
import { supabase } from './supabase';

const redirectUri = 'streakwar://strava-auth';

export function isDirectStravaEnabled() {
  return process.env.EXPO_PUBLIC_DIRECT_STRAVA_ENABLED === 'true';
}

export async function connectStrava(): Promise<'connected' | 'cancelled' | 'failed'> {
  const { data, error } = await supabase.functions.invoke<{ url: string; state: string }>(
    'strava-sync', { body: { action: 'authorize' } },
  );
  if (error || !data?.url?.startsWith('https://www.strava.com/oauth/authorize?') || !data.state) return 'failed';
  const outcome = await WebBrowser.openAuthSessionAsync(data.url, redirectUri);
  if (outcome.type !== 'success') return 'cancelled';
  const url = new URL(outcome.url);
  if (url.protocol !== 'streakwar:' || url.hostname !== 'strava-auth') return 'failed';
  if (url.searchParams.get('error') === 'access_denied') return 'cancelled';
  const returnedState = url.searchParams.get('state');
  const ticket = url.searchParams.get('ticket');
  if (returnedState !== data.state || !ticket) return 'failed';
  const exchange = await supabase.functions.invoke<{ status: string }>('strava-sync', {
    body: { action: 'exchange', state: returnedState, ticket },
  });
  return !exchange.error && exchange.data?.status === 'connected' ? 'connected' : 'failed';
}

export async function syncStrava(userId: string): Promise<'synced' | 'skipped' | 'disconnected'> {
  if (!isDirectStravaEnabled() || !userId) return 'skipped';
  const session = await supabase.auth.getSession();
  if (session.data.session?.user.id !== userId) return 'skipped';
  const { data: connection, error: linkError } = await supabase.from('device_connections')
    .select('is_active').eq('user_id', userId).eq('provider', 'strava').maybeSingle();
  if (linkError) throw new Error('Could not check Strava connection');
  if (!connection?.is_active) return 'skipped';
  const { data, error } = await supabase.functions.invoke<{ status: 'synced' | 'skipped' | 'disconnected' }>(
    'strava-sync', { body: { action: 'sync' } },
  );
  if (error || !data) throw new Error('Could not sync Strava');
  if (data.status !== 'skipped') DeviceEventEmitter.emit(NATIVE_ACTIVITY_SYNCED, userId);
  return data.status;
}

export async function disconnectStrava(userId: string): Promise<boolean> {
  const { data, error } = await supabase.functions.invoke<{ status: string }>(
    'strava-sync', { body: { action: 'disconnect' } },
  );
  if (error || data?.status !== 'disconnected') return false;
  DeviceEventEmitter.emit(NATIVE_ACTIVITY_SYNCED, userId);
  return true;
}
