import AsyncStorage from '@react-native-async-storage/async-storage';
import { initialize, getGrantedPermissions, readRecords, aggregateRecord } from 'react-native-health-connect';
import { initHealthConnect, checkHealthConnectGranted, pollHealthConnect } from '../lib/healthConnect';
import { supabase } from '../lib/supabase';

jest.mock('react-native', () => ({ Platform: { OS: 'android' }, Linking: {} }));
jest.mock('react-native-health-connect', () => ({
  ExerciseType: jest.requireActual('react-native-health-connect/lib/commonjs/constants').ExerciseType,
  initialize: jest.fn(),
  getGrantedPermissions: jest.fn(),
  readRecords: jest.fn(),
  aggregateRecord: jest.fn(),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
}));
jest.mock('../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('../lib/logger', () => ({ logger: { warn: jest.fn() } }));

const getItem = AsyncStorage.getItem as jest.Mock;
const setItem = AsyncStorage.setItem as jest.Mock;
const read = readRecords as jest.Mock;
const aggregate = aggregateRecord as jest.Mock;
const from = supabase.from as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  getItem.mockReset().mockResolvedValue(null);
  read.mockReset().mockResolvedValue({ records: [] });
  aggregate.mockReset().mockResolvedValue({ COUNT_TOTAL: 0 });
  (initialize as jest.Mock).mockResolvedValue(true);
  (getGrantedPermissions as jest.Mock).mockResolvedValue([{ accessType: 'read', recordType: 'ExerciseSession' }]);
});

it('releases the sync lock after a cursor read fails and scopes the next run to its account', async () => {
  getItem.mockRejectedValueOnce(new Error('Storage error'));

  expect(await pollHealthConnect('user-1')).toBeNull();
  expect(setItem).not.toHaveBeenCalled();
  expect(await pollHealthConnect('user-2')).toBe(0);
  expect(read.mock.calls.map(([type]) => type)).toEqual(['ExerciseSession']);
  expect(aggregate).not.toHaveBeenCalled();

  expect(getItem.mock.calls).toEqual([['health_connect_last_sync:user-1'], ['health_connect_last_sync:user-2']]);
  expect(setItem).toHaveBeenCalledWith('health_connect_last_sync:user-2', expect.any(String));
});

it('preserves the cursor when writing the daily steps fails', async () => {
  (getGrantedPermissions as jest.Mock).mockResolvedValue([{ accessType: 'read', recordType: 'ExerciseSession' }, { accessType: 'read', recordType: 'Steps' }]);
  aggregate.mockResolvedValue({ COUNT_TOTAL: 2000 });
  from.mockReturnValue({
    ...dailyStepsQuery(null),
    insert: jest.fn().mockResolvedValue({ error: { code: 'offline' } }),
  });

  expect(await pollHealthConnect('user-1')).toBeNull();
  expect(setItem).not.toHaveBeenCalled();
});

function dailyStepsQuery(existing: { id: string } | null) {
  return {
    select: jest.fn().mockReturnThis(),
    match: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: existing, error: null }),
    insert: jest.fn().mockResolvedValue({ error: null }),
    update: jest.fn().mockReturnThis(),
    neq: jest.fn().mockResolvedValue({ error: null }),
  };
}

it('finishes each missed local day, retries after a partial failure and counts each day once', async () => {
  jest.useFakeTimers();
  try {
    // Calendar dates are local, including the November DST change in New York.
    const last = new Date(2026, 9, 31, 21);
    const now = new Date(2026, 10, 2, 8);
    jest.setSystemTime(now);
    const midnight = (offset: number) => new Date(2026, 9, 31 + offset).toISOString();
    const dates = ['2026-10-31', '2026-11-01', '2026-11-02'];
    const totals = [2300, 4100, 380];
    const saved = new Map([['steps_2026-10-31', 1700]]);
    getItem.mockResolvedValue(last.toISOString());
    (getGrantedPermissions as jest.Mock).mockResolvedValue([{ accessType: 'read', recordType: 'ExerciseSession' }, { accessType: 'read', recordType: 'Steps' }]);
    let offline = true;
    aggregate.mockImplementation(async ({ timeRangeFilter: range }) => {
      const index = dates.findIndex((_, i) => midnight(i) === range.startTime);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(range.endTime).toBe(index === 2 ? now.toISOString() : midnight(index + 1));
      if (offline && index === 1) { offline = false; throw Error('Disconnected'); }
      return { COUNT_TOTAL: totals[index], dataOrigins: ['phone', 'watch'] };
    });
    from.mockImplementation(() => {
      let id: string;
      let value: number;
      const q = {
        select: () => q, limit: () => q,
        match: (scope: { external_activity_id: string }) => { id = scope.external_activity_id; return q; },
        maybeSingle: async () => ({ data: saved.has(id) ? { id } : null }),
        update: (row: { steps: number }) => { value = row.steps; return q; },
        neq: async () => { saved.set(id, value); return { error: null }; },
        insert: async (row: { external_activity_id: string; steps: number }) => {
          if (saved.has(row.external_activity_id)) throw Error('Duplicate');
          saved.set(row.external_activity_id, row.steps); return { error: null };
        },
      };
      return q;
    });
    expect(await pollHealthConnect('user-1')).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
    expect(saved.get('steps_2026-10-31')).toBe(2300);
    expect(await pollHealthConnect('user-1')).toBe(2);
    expect(await pollHealthConnect('user-1')).toBe(0);
    expect([...saved.values()]).toEqual(totals);
    expect(setItem).toHaveBeenCalledWith('health_connect_steps_last_sync:user-1', now.toISOString());
  } finally { jest.useRealTimers(); }
});

it('leaves the cursor intact after Health Connect fails to aggregate steps', async () => {
  (getGrantedPermissions as jest.Mock).mockResolvedValue([{ accessType: 'read', recordType: 'ExerciseSession' }, { accessType: 'read', recordType: 'Steps' }]);
  aggregate.mockRejectedValue(new Error('Read failed'));
  expect(await pollHealthConnect('user-1')).toBeNull();
  expect(setItem).not.toHaveBeenCalled();
});

it('imports a phone/watch walk once across pages and counts a second consecutive walk', async () => {
  const exercise = {
    exerciseType: 79, startTime: '2026-11-20T14:00:00Z', endTime: '2026-11-20T14:25:00Z',
  };
  read.mockResolvedValueOnce({
    records: [{ ...exercise, metadata: { id: 'watch-native-id', dataOrigin: 'watch' } }],
    pageToken: 'next-page',
  }).mockResolvedValueOnce({
    records: [
      { ...exercise, startTime: '2026-11-20T14:00:19Z', endTime: '2026-11-20T14:25:39Z', metadata: { id: 'phone-native-id', dataOrigin: 'phone' } },
      { ...exercise, startTime: '2026-11-20T14:25:40Z', endTime: '2026-11-20T14:50:00Z', metadata: { id: 'separate-walk' } },
    ],
  });
  const query = {
    select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockResolvedValue({ data: [], error: null }),
    insert: jest.fn().mockResolvedValue({ count: 2, error: null }),
  };
  from.mockReturnValue(query);
  expect(await pollHealthConnect('user-1')).toBe(2);
  expect(read.mock.calls[1][1]).toHaveProperty('pageToken', 'next-page');
  expect(query.insert).toHaveBeenCalledTimes(1);
  const rows = query.insert.mock.calls[0][0];
  expect(rows).toHaveLength(2);
  expect(rows[0]).toEqual(expect.objectContaining({
    activity_type: 'walk', duration_minutes: 25, external_activity_id: expect.stringMatching(/^hc_session:79:/),
  }));
  expect(rows[0].external_activity_id).not.toBe(rows[1].external_activity_id);
});

it('recognizes a legacy import using the native ID from either source', async () => {
  const exercise = {
    exerciseType: 56, startTime: '2026-11-20T14:00:00Z', endTime: '2026-11-20T14:25:00Z',
  };
  read.mockResolvedValue({ records: [
    { ...exercise, metadata: { id: 'new-source-id' } },
    { ...exercise, metadata: { id: 'already-saved-id' } },
  ] });
  const query = {
    select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockResolvedValue({ data: [{ external_activity_id: 'already-saved-id' }], error: null }),
    insert: jest.fn(),
  };
  from.mockReturnValue(query);
  expect(await pollHealthConnect('user-1')).toBe(0);
  expect(query.in).toHaveBeenCalledWith('external_activity_id', expect.arrayContaining(['new-source-id', 'already-saved-id']));
  expect(query.insert).not.toHaveBeenCalled();
});

it('uses SDK exercise categories, keeps overlapping different sports separate and honors the committed insert count', async () => {
  const codes = [36, 70, 81, 73, 74, 75, 27, 44, 62, 38, 999];
  read.mockResolvedValue({ records: codes.map(exerciseType => ({
    exerciseType, startTime: '2026-11-20T14:00:00Z', endTime: '2026-11-20T14:25:00Z',
    metadata: { id: 'device-' + exerciseType },
  })).reverse() });
  const q = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockResolvedValue({ data: [] }), insert: jest.fn().mockResolvedValue({ count: 10 }) };
  from.mockReturnValue(q);
  expect(await pollHealthConnect('user-1')).toBe(10);
  const types = Object.fromEntries(q.insert.mock.calls[0][0].map((row: { external_activity_id: string; activity_type: string }) =>
    [row.external_activity_id.split(':')[1], row.activity_type]));
  expect(codes.map(code => types[code])).toEqual(['hiit', 'lift', 'lift', 'swim', 'swim', 'sport', 'sport', 'sport', 'sport', 'sport', 'other']);
});

it('keeps saved steps when a device has no source records for a previously synced day', async () => {
  (getGrantedPermissions as jest.Mock).mockResolvedValue([{ accessType: 'read', recordType: 'ExerciseSession' }, { accessType: 'read', recordType: 'Steps' }]);
  aggregate.mockResolvedValue({ COUNT_TOTAL: 0, dataOrigins: [] });
  expect(await pollHealthConnect('user-1')).toBe(0);
  expect(from).not.toHaveBeenCalled();
});

it('syncs with steps-only consent and leaves the workout cursor untouched', async () => {
  (getGrantedPermissions as jest.Mock).mockResolvedValue([{ accessType: 'read', recordType: 'Steps' }]);
  expect(await initHealthConnect()).toBe(true);
  expect(await checkHealthConnectGranted()).toBe(true);
  expect(await pollHealthConnect('steps-only')).toBe(0);
  expect(aggregate).toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  expect(setItem.mock.calls.map(([key]) => key)).toEqual(['health_connect_steps_last_sync:steps-only']);
});

it('shares a poll between foreground and manual sync and can start a fresh one afterwards', async () => {
  const foreground = pollHealthConnect('concurrent');
  expect(pollHealthConnect('concurrent')).toBe(foreground);
  await expect(foreground).resolves.toBe(0);
  expect(read).toHaveBeenCalledTimes(1);
  await pollHealthConnect('concurrent');
  expect(read).toHaveBeenCalledTimes(2);
});

it('retries a workout when a permitted distance read fails instead of saving incomplete metrics', async () => {
  (getGrantedPermissions as jest.Mock).mockResolvedValue([
    { accessType: 'read', recordType: 'ExerciseSession' }, { accessType: 'read', recordType: 'Distance' },
  ]);
  read.mockResolvedValue({ records: [{ exerciseType: 79, startTime: '2026-11-20T14:00:00Z',
    endTime: '2026-11-20T14:25:00Z', metadata: { id: 'walk' } }] });
  const query = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), in: jest.fn().mockResolvedValue({ data: [] }),
    insert: jest.fn().mockResolvedValue({ count: 1 }) };
  from.mockReturnValue(query);
  aggregate.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce({ DISTANCE: { inMeters: 1250 } });
  expect(await pollHealthConnect('runner')).toBeNull();
  expect(query.insert).not.toHaveBeenCalled();
  expect(setItem).not.toHaveBeenCalled();
  expect(await pollHealthConnect('runner')).toBe(1);
  expect(query.insert.mock.calls[0][0][0].distance_km).toBe(1.25);
});
