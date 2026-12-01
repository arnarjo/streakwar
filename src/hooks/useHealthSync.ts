import { useState, useCallback, useRef } from 'react';
import { AppState, DeviceEventEmitter, Platform } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { NATIVE_ACTIVITY_SYNCED } from '../lib/dailyStreak';
import { supabase } from '../lib/supabase';
import { initHealthKit, syncRecentWorkouts, teardownHealthKit } from '../lib/healthKit';
import { initHealthConnect, checkHealthConnectGranted, pollHealthConnect } from '../lib/healthConnect';
import { persistUserId, clearUserId, registerBackgroundSync, unregisterBackgroundSync, recordNativeSync } from '../lib/backgroundSync';

export type ProviderKey =
  | 'apple_health'
  | 'health_connect'
  | 'strava'
  | 'samsung_health';

type ConnectResult = { success: boolean; message: string; needsPermissions?: boolean };

interface DeviceConnection {
  provider: ProviderKey;
  is_active: boolean;
  last_synced_at: string | null;
}

export const PROVIDER_META: Record<ProviderKey, { label: string; icon: string; platform: 'ios' | 'android' | 'both' }> = {
  apple_health:   { label: 'Apple Health',     icon: '🍎', platform: 'ios' },
  health_connect: { label: 'Health Connect',   icon: '💚', platform: 'android' },
  strava:         { label: 'Strava',            icon: '🟠', platform: 'both' },
  samsung_health: { label: 'Samsung Health',   icon: '📱', platform: 'android' },
};

export function useHealthSync(userId: string) {
  const [savedConnections, setConnections] = useState<{ userId: string; rows: DeviceConnection[]; error: boolean }>();
  const current = savedConnections?.userId === userId ? savedConnections : undefined;
  const connections = current?.rows ?? [];
  const fetchSequence = useRef(0);
  const [syncing, setSyncing] = useState(false);
  const syncInFlight = useRef(false);
  const nativeProvider: ProviderKey = Platform.OS === 'ios' ? 'apple_health' : 'health_connect';

  const fetchConnections = useCallback(async () => {
    const sequence = ++fetchSequence.current;
    if (!userId) return;
    try {
      const { data, error } = await supabase.from('device_connections')
        .select('provider, is_active, last_synced_at').eq('user_id', userId);
      if (error) throw error;
      if (sequence === fetchSequence.current) setConnections({ userId, rows: data ?? [], error: false });
    } catch {
      if (sequence === fetchSequence.current) setConnections(previous => ({
        userId, rows: previous?.userId === userId ? previous.rows : [], error: true,
      }));
    }
  }, [userId]);

  useFocusEffect(useCallback(() => {
    void fetchConnections();
    const synced = DeviceEventEmitter.addListener(NATIVE_ACTIVITY_SYNCED, (owner: string) => {
      if (owner === userId) void fetchConnections();
    });
    const app = AppState.addEventListener('change', state => {
      if (state === 'active') void fetchConnections();
    });
    return () => {
      fetchSequence.current++;
      synced.remove();
      app.remove();
    };
  }, [fetchConnections, userId]));

  const runNativeSync = useCallback(async (): Promise<number | null> => {
    if (!userId || syncInFlight.current) return null;
    syncInFlight.current = true;
    setSyncing(true);
    try {
      const count = Platform.OS === 'ios' ? await syncRecentWorkouts(userId) : await pollHealthConnect(userId);
      if (count === null) return null;
      await recordNativeSync(userId);
      return count;
    } catch {
      return null;
    } finally {
      syncInFlight.current = false;
      setSyncing(false);
    }
  }, [userId]);

  const saveNativeConnection = useCallback(async (provider: ProviderKey) => {
    const { error } = await supabase.from('device_connections').upsert({
      user_id: userId,
      provider,
      is_active: true,
    }, { onConflict: 'user_id,provider' });
    if (error) return false;

    await persistUserId(userId);
    await registerBackgroundSync();
    await fetchConnections();
    return true;
  }, [userId, fetchConnections]);

  const finishConnection = useCallback(async (): Promise<ConnectResult> => {
    if (!await saveNativeConnection(nativeProvider)) {
      if (nativeProvider === 'apple_health') teardownHealthKit();
      return { success: false, message: 'Could not save the device connection. Check your connection and try again.' };
    }
    const count = await runNativeSync();
    return { success: true, message: count === null
      ? 'Connected. The first sync could not finish. Try Sync now.'
      : 'Your latest activity has been synced.' };
  }, [nativeProvider, saveNativeConnection, runNativeSync]);

  const connectNative = useCallback(async (returningFromSettings = false): Promise<ConnectResult> => {
    if (!userId) return { success: false, message: 'Sign in to connect a device.' };
    if (Platform.OS === 'ios') {
      if (!await initHealthKit(userId)) {
        return { success: false, message: 'Allow StreakWar to read activity in your Apple Health settings.' };
      }
    } else {
      const allowed = returningFromSettings ? await checkHealthConnectGranted(true) : await initHealthConnect();
      if (!allowed) return {
        success: false, needsPermissions: !returningFromSettings,
        message: 'Allow StreakWar to read steps or exercise in Health Connect, then try again.',
      };
    }
    return finishConnection();
  }, [userId, finishConnection]);

  /** Trigger a manual foreground sync */
  const syncNow = useCallback(() => connections.some(c => c.provider === nativeProvider && c.is_active)
    ? runNativeSync()
    : Promise.resolve(null), [connections, nativeProvider, runNativeSync]);

  /** Disconnect a provider */
  const disconnect = useCallback(async (provider: ProviderKey): Promise<boolean> => {
    const { error } = await supabase
      .from('device_connections')
      .update({ is_active: false })
      .eq('user_id', userId)
      .eq('provider', provider);
    if (error) return false;

    const nativeProv: ProviderKey = Platform.OS === 'ios' ? 'apple_health' : 'health_connect';
    if (provider === nativeProv) {
      if (Platform.OS === 'ios') teardownHealthKit();
      await clearUserId();
      await unregisterBackgroundSync();
    }

    await fetchConnections();
    return true;
  }, [userId, fetchConnections]);

  function isConnected(provider: ProviderKey): boolean {
    return connections.some(c => c.provider === provider && c.is_active);
  }

  const lastSyncedAt = connections.filter(c => c.is_active && c.last_synced_at)
    .map(c => c.last_synced_at!).sort().at(-1);

  return {
    connections,
    connectionStatus: !current ? 'loading' : current.error ? 'error' : 'ready',
    syncing,
    lastSynced: lastSyncedAt ? new Date(lastSyncedAt) : null,
    isConnected,
    connectNative,
    syncNow,
    disconnect,
    nativeProvider,
    refresh: fetchConnections,
  };
}
