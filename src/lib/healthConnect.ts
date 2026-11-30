/** Health Connect access for linked Android accounts. */

import { Platform, Linking } from 'react-native';
import { logger } from './logger';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';
import { toLocalDate } from './dateUtils';
import type { ActivityType } from '../types/database';
import type { requestPermission, RecordResult } from 'react-native-health-connect';

let HealthConnect: typeof import('react-native-health-connect') | null = null;

if (Platform.OS === 'android') {
  try {
    HealthConnect = require('react-native-health-connect');
  } catch {
    // Package not linked
  }
}

const LAST_SYNC_KEY = 'health_connect_last_sync';
const DAY_MS = 24 * 60 * 60 * 1000;

type ImportedSession = {
  key: string;
  start: string;
  end: string;
  type: number;
  startMs: number;
  endMs: number;
  originalIds: string[];
};

function groupSessions(records: RecordResult<'ExerciseSession'>[]): ImportedSession[] {
  const sessions: ImportedSession[] = [];
  const candidates = records.flatMap(record => {
    const id = record.metadata?.id;
    const startMs = Date.parse(record.startTime);
    const endMs = Date.parse(record.endTime);
    if (!id || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];
    return [{ type: record.exerciseType, startMs, endMs, id }];
  }).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.type - b.type);

  for (const { type, startMs, endMs, id } of candidates) {
    const key = `hc_session:${type}:${startMs}:${endMs}`;
    let match: ImportedSession | undefined;
    // Compare against the group's original boundaries so successive variants cannot drift.
    for (let i = sessions.length - 1; i >= 0; i--) {
      const session = sessions[i];
      if (startMs - session.startMs > 60_000) break;
      const overlap = Math.min(endMs, session.endMs) - startMs;
      if (type === session.type && Math.abs(endMs - session.endMs) <= 60_000 &&
          overlap * 10 >= Math.max(endMs - startMs, session.endMs - session.startMs) * 9) {
        match = session;
        break;
      }
    }
    if (match) {
      match.originalIds.push(key, id);
    } else {
      sessions.push({ key, type, startMs, endMs, start: new Date(startMs).toISOString(),
        end: new Date(endMs).toISOString(), originalIds: [id] });
    }
  }
  return sessions;
}

const HC_RECORD_TYPES = [
  'ExerciseSession',
  'Steps',
  'Distance',
  'ActiveCaloriesBurned',
] as const;

function readableRecords(permissions: Awaited<ReturnType<typeof requestPermission>>) {
  return new Set(permissions.flatMap(p => p.accessType === 'read' ? [p.recordType] : []));
}

function canSyncActivity(readable: ReturnType<typeof readableRecords>) {
  return readable.has('ExerciseSession') || readable.has('Steps');
}

function mapHCExerciseType(code: number, types: typeof import('react-native-health-connect').ExerciseType): ActivityType {
  const activity: Record<number, ActivityType> = {
    [types.RUNNING]: 'run', [types.RUNNING_TREADMILL]: 'run',
    [types.WALKING]: 'walk', [types.HIKING]: 'walk',
    [types.BIKING]: 'cycle', [types.BIKING_STATIONARY]: 'cycle',
    [types.SWIMMING_OPEN_WATER]: 'swim', [types.SWIMMING_POOL]: 'swim',
    [types.STRENGTH_TRAINING]: 'lift', [types.WEIGHTLIFTING]: 'lift',
    [types.YOGA]: 'yoga', [types.HIGH_INTENSITY_INTERVAL_TRAINING]: 'hiit',
    [types.FENCING]: 'sport', [types.TABLE_TENNIS]: 'sport', [types.MARTIAL_ARTS]: 'sport',
    [types.ICE_HOCKEY]: 'sport', [types.SNOWBOARDING]: 'sport',
  };
  return activity[code] ?? 'other';
}

/**
 * Requests Health Connect permissions and returns true if workouts or steps can be read.
 * Requires MainActivity.kt to call HealthConnectPermissionDelegate.setPermissionDelegate(this)
 * in onCreate() (handled by plugins/withHealthConnectMainActivity.js).
 */
export async function initHealthConnect(): Promise<boolean> {
  if (Platform.OS !== 'android' || !HealthConnect) {
    return false;
  }
  try {
    const { initialize, requestPermission, getGrantedPermissions } = HealthConnect;
    const available = await initialize();
    if (!available) {
      return false;
    }

    // Check already-granted permissions first — requestPermission() returns []
    // when called again on already-granted permissions on some HC versions.
    const alreadyGranted = await getGrantedPermissions();
    if (canSyncActivity(readableRecords(alreadyGranted))) {
      return true;
    }

    const requested = HC_RECORD_TYPES.map(type => ({ accessType: 'read' as const, recordType: type }));
    const granted = await requestPermission(requested);

    return canSyncActivity(readableRecords(granted));
  } catch {
    logger.warn('[HealthConnect] Permission request failed');
    return false;
  }
}

/**
 * Opens the Health Connect permissions page for StreakWar.
 * On Android 14+ with a Play Store install the deep link takes the user directly
 * to StreakWar's permission toggles. Falls back to general HC settings on older
 * Android versions or if the deep link is unavailable.
 */
export async function openHealthConnectPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    if (!HealthConnect) return false;
    const { initialize, openHealthConnectSettings } = HealthConnect;
    const available = await initialize();
    if (!available) return false;

    // Try the direct per-app permissions deep link (Android 14+, Play Store builds).
    // Skip canOpenURL — it returns false on some OEM builds even when the scheme is declared.
    const deepLink = 'android-health-connect://manage-health-permissions/is.streakwar.app';
    try {
      await Linking.openURL(deepLink);
      return true;
    } catch { /* deep link not supported, fall through to settings */ }

    openHealthConnectSettings();
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns true when the user allows workouts or daily steps to be read.
 * Pass stabilize=true after returning from HC settings — on OEM builds (Samsung, Xiaomi)
 * the client reconnects asynchronously after an app switch and needs a moment to settle.
 */
export async function checkHealthConnectGranted(stabilize = false): Promise<boolean> {
  if (Platform.OS !== 'android' || !HealthConnect) return false;
  try {
    const { initialize, getGrantedPermissions } = HealthConnect;
    const available = await initialize();
    if (!available) {
      return false;
    }
    if (stabilize) {
      await new Promise(r => setTimeout(r, 600));
    }
    const granted = await getGrantedPermissions();
    return canSyncActivity(readableRecords(granted));
  } catch {
    logger.warn('[HealthConnect] Could not read permissions');
    return false;
  }
}

const activePolls = new Map<string, Promise<number | null>>();

/** Poll Health Connect for activities since the last sync and write new ones to Supabase */
export function pollHealthConnect(userId: string): Promise<number | null> {
  if (!userId || Platform.OS !== 'android' || !HealthConnect) return Promise.resolve(null);
  const active = activePolls.get(userId);
  if (active) return active;

  const poll = syncHealthConnect(userId, HealthConnect).finally(() => { activePolls.delete(userId); });
  activePolls.set(userId, poll);
  return poll;
}

async function syncHealthConnect(userId: string, client: NonNullable<typeof HealthConnect>): Promise<number | null> {
  let synced = 0;

  try {
    const { initialize, getGrantedPermissions, readRecords, aggregateRecord, ExerciseType } = client;
    if (!await initialize()) return null;
    const readable = readableRecords(await getGrantedPermissions());
    if (!canSyncActivity(readable)) return null;
    const readWorkouts = readable.has('ExerciseSession');

    const cursorKey = `${LAST_SYNC_KEY}:${userId}`;
    const previous = Date.parse(await AsyncStorage.getItem(cursorKey) ?? '');
    const nowMs = Date.now();
    const startTime = new Date(Number.isFinite(previous) && previous <= nowMs
      ? Math.max(nowMs - 29 * DAY_MS, previous - 2 * DAY_MS)
      : nowMs - 7 * DAY_MS).toISOString();
    const endTime = new Date(nowMs).toISOString();

    const records: RecordResult<'ExerciseSession'>[] = [];
    let pageToken: string | undefined;
    const seenTokens = new Set<string>();
    while (readWorkouts) {
      const page = await readRecords('ExerciseSession', {
        timeRangeFilter: { operator: 'between', startTime, endTime },
        ...(pageToken ? { pageToken } : {}),
      });
      records.push(...(Array.isArray(page) ? page : page.records));
      const nextToken = Array.isArray(page) ? undefined : page.pageToken || undefined;
      if (!nextToken) break;
      if (seenTokens.has(nextToken)) throw new Error('Health Connect repeated its page token');
      seenTokens.add(nextToken);
      pageToken = nextToken;
    }

    const sessions = groupSessions(records);
    const keys = [...new Set(sessions.flatMap(session => [session.key, ...session.originalIds]))];
    const saved = new Set<string>();
    for (let i = 0; i < keys.length; i += 50) {
      const { data, error } = await supabase.from('workout_posts')
        .select('external_activity_id')
        .eq('user_id', userId)
        .eq('source', 'health_connect')
        .in('external_activity_id', keys.slice(i, i + 50));
      if (error) throw error;
      for (const row of data ?? []) saved.add(row.external_activity_id);
    }

    const pending = sessions.filter(s => !saved.has(s.key) && !s.originalIds.some(id => saved.has(id)));
    for (let index = 0; index < pending.length; index += 20) {
      const rows = await Promise.all(pending.slice(index, index + 20).map(async session => {
        const timeRangeFilter = { operator: 'between' as const, startTime: session.start, endTime: session.end };
        const [distance, energy] = await Promise.all([
          readable.has('Distance')
            ? aggregateRecord({ recordType: 'Distance', timeRangeFilter })
            : null,
          readable.has('ActiveCaloriesBurned')
            ? aggregateRecord({ recordType: 'ActiveCaloriesBurned', timeRangeFilter })
            : null,
        ]);
        const minutes = Math.round((Date.parse(session.end) - Date.parse(session.start)) / 60000);
        const km = (distance?.DISTANCE?.inMeters ?? 0) / 1000;
        const calories = Math.round(energy?.ACTIVE_CALORIES_TOTAL?.inKilocalories ?? 0);
        return {
          user_id: userId, challenge_id: null, activity_type: mapHCExerciseType(session.type, ExerciseType),
          duration_minutes: minutes > 0 ? minutes : null, distance_km: km > 0 ? km : null,
          calories: calories > 0 ? calories : null, source: 'health_connect',
          external_activity_id: session.key, workout_date: toLocalDate(session.start),
        };
      }));
      const { count, error } = await supabase.from('workout_posts').insert(rows, { count: 'exact' });
      if (error) throw error;
      synced += count ?? 0;
    }

    if (readable.has('Steps')) {
      const stepsKey = `health_connect_steps_last_sync:${userId}`;
      const lastSteps = Date.parse(await AsyncStorage.getItem(stepsKey) ?? '');
      // Re-read yesterday for delayed device writes. Backfill missed days on return
      // and the previous week on first use or upgrade from the today-only importer.
      const yesterday = new Date(nowMs);
      yesterday.setHours(0, 0, 0, 0);
      yesterday.setDate(yesterday.getDate() - 1);
      const upgradeStart = Number.isFinite(previous) ? Math.min(previous, nowMs - 7 * DAY_MS) : nowMs - 7 * DAY_MS;
      const start = Number.isFinite(lastSteps) && lastSteps <= nowMs
        ? Math.max(nowMs - 29 * DAY_MS, Math.min(lastSteps, yesterday.getTime()))
        : Math.max(nowMs - 29 * DAY_MS, upgradeStart);
      const day = new Date(start);
      day.setHours(0, 0, 0, 0);
      while (day.getTime() < nowMs) {
        const next = new Date(day);
        next.setDate(next.getDate() + 1);
        const { COUNT_TOTAL: steps, dataOrigins } = await aggregateRecord({
          recordType: 'Steps',
          timeRangeFilter: { operator: 'between', startTime: day.toISOString(),
            endTime: new Date(Math.min(next.getTime(), nowMs)).toISOString() },
        });
        if (!Number.isSafeInteger(steps) || steps < 0) return null;
        // Native aggregation returns zero with no origins when this device has no records.
        if (steps > 0 || dataOrigins?.length) {
          if (await saveDailySteps(userId, toLocalDate(day), steps)) synced++;
        }
        day.setTime(next.getTime());
      }
      await AsyncStorage.setItem(stepsKey, endTime);
    }
    if (readWorkouts) await AsyncStorage.setItem(cursorKey, endTime);
    return synced;
  } catch (e) {
    logger.warn('[HealthConnect] poll failed', e instanceof Error ? e.name : undefined);
    return null;
  }
}

async function saveDailySteps(userId: string, localDate: string, steps: number) {
  const externalId = `steps_${localDate}`;
  const scope = { user_id: userId, source: 'health_connect', external_activity_id: externalId };
  const { data: existing, error: lookupError } = await supabase.from('workout_posts')
    .select('id').match(scope).limit(1).maybeSingle();
  if (lookupError) throw lookupError;

  // Store a personal original. The database attaches it to challenges covering this date.
  if (!existing) {
    if (steps === 0) return false;
    const { error } = await supabase.from('workout_posts').insert({
      ...scope, challenge_id: null, activity_type: 'walk', steps, workout_date: localDate,
    });
    if (!error) return true;
    if (error.code !== '23505') throw error;
  }

  const { error } = await supabase.from('workout_posts')
    .update({ steps }).match(scope).neq('steps', steps);
  if (error) throw error;
  return false;
}
