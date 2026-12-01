/**
 * Background sync task
 *
 * Registers an expo-background-fetch task that runs every ~15 minutes
 * (the minimum Android allows for background work).
 *
 * On Android  → polls Health Connect for new activities
 * On iOS      → HealthKit background delivery handles this natively via
 *               observeWorkouts() registered in healthKit.ts; we still
 *               run a secondary fetch task as a safety net for steps.
 *
 * Register this task before the NavigationContainer mounts (in App.tsx).
 */

import * as BackgroundFetch from 'expo-background-fetch';
import * as TaskManager from 'expo-task-manager';
import { DeviceEventEmitter, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';
import { logger } from './logger';
import { NATIVE_ACTIVITY_SYNCED } from './dailyStreak';
import { pollHealthConnect } from './healthConnect';
import { syncRecentWorkouts, syncTodaySteps } from './healthKit';
import { syncStrava } from './strava';

const BACKGROUND_SYNC_TASK = 'streakwar-health-sync';
const USER_ID_KEY = 'streakwar_user_id';
const nativeProvider = Platform.select({ ios: 'apple_health', android: 'health_connect' });

/** Call this when the user logs in to persist their ID for background tasks */
export async function persistUserId(userId: string) {
  await AsyncStorage.setItem(USER_ID_KEY, userId);
}

/** Call this when the user logs out */
export async function clearUserId() {
  await AsyncStorage.removeItem(USER_ID_KEY);
}

export async function isNativeHealthSyncEnabled(userId: string): Promise<boolean> {
  if (!nativeProvider) return false;
  const { data, error } = await supabase
    .from('device_connections')
    .select('is_active')
    .eq('user_id', userId)
    .eq('provider', nativeProvider)
    .maybeSingle();
  if (error) throw error;
  return data?.is_active === true;
}

export async function recordNativeSync(userId: string, provider = nativeProvider): Promise<void> {
  const { error } = await supabase
    .from('device_connections')
    .update({ last_synced_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('provider', provider)
    .eq('is_active', true);
  if (error) throw error;
  DeviceEventEmitter.emit(NATIVE_ACTIVITY_SYNCED, userId);
}

export async function syncHealthConnectOnOpen(userId: string): Promise<void> {
  if (Platform.OS !== 'android' || !await isNativeHealthSyncEnabled(userId)) return;
  const { data } = await supabase.auth.getSession();
  if (data.session?.user.id !== userId) return;
  const count = await pollHealthConnect(userId);
  if (count !== null) await recordNativeSync(userId);
}

// Define the task before any component mounts
TaskManager.defineTask(BACKGROUND_SYNC_TASK, async () => {
  try {
    const userId = await AsyncStorage.getItem(USER_ID_KEY);
    if (!userId) return BackgroundFetch.BackgroundFetchResult.NoData;

    // JWT may have expired in background — refresh before making authenticated DB calls
    let { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      const { data } = await supabase.auth.refreshSession();
      session = data.session;
    }
    if (session?.user.id !== userId) return BackgroundFetch.BackgroundFetchResult.Failed;
    const stravaSync = syncStrava(userId).catch(() => 'skipped');
    if (!await isNativeHealthSyncEnabled(userId)) return await stravaSync === 'synced'
      ? BackgroundFetch.BackgroundFetchResult.NewData
      : BackgroundFetch.BackgroundFetchResult.NoData;

    let synced = 0;

    if (Platform.OS === 'android') {
      const count = await pollHealthConnect(userId);
      if (count === null) return BackgroundFetch.BackgroundFetchResult.Failed;
      synced = count;
    } else if (Platform.OS === 'ios') {
      // Steps and recent workouts are independent — run in parallel
      const [, workoutsSynced] = await Promise.all([
        syncTodaySteps(userId),
        syncRecentWorkouts(userId),
      ]);
      if (workoutsSynced === null) return BackgroundFetch.BackgroundFetchResult.Failed;
      synced = workoutsSynced;
    }

    await recordNativeSync(userId);

    return synced > 0 || await stravaSync === 'synced'
      ? BackgroundFetch.BackgroundFetchResult.NewData
      : BackgroundFetch.BackgroundFetchResult.NoData;
  } catch (err) {
    logger.warn('[BackgroundSync] task error:', err);
    return BackgroundFetch.BackgroundFetchResult.Failed;
  }
});

/** Register the background fetch task – call once at app startup */
export async function registerBackgroundSync(): Promise<void> {
  try {
    const status = await BackgroundFetch.getStatusAsync();
    if (
      status === BackgroundFetch.BackgroundFetchStatus.Restricted ||
      status === BackgroundFetch.BackgroundFetchStatus.Denied
    ) {
      return;
    }

    const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK);
    if (!isRegistered) {
      await BackgroundFetch.registerTaskAsync(BACKGROUND_SYNC_TASK, {
        minimumInterval: 15 * 60, // 15 minutes
        stopOnTerminate: false,   // keep running after app is closed (Android)
        startOnBoot: true,        // restart on device reboot (Android)
      });
    }
  } catch (err) {
    logger.warn('[BackgroundSync] register failed:', err);
  }
}

/** Unregister – call on logout */
export async function unregisterBackgroundSync(): Promise<void> {
  try {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK);
    if (isRegistered) {
      await BackgroundFetch.unregisterTaskAsync(BACKGROUND_SYNC_TASK);
    }
  } catch (err) {
    logger.warn('[BackgroundSync] unregister failed:', err);
  }
}
