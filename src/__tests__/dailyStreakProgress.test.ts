import { act, renderHook } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { useDailyStreakProgress } from '../hooks/useDailyStreakProgress';
import { NATIVE_ACTIVITY_SYNCED } from '../lib/dailyStreak';
import { toLocalDate } from '../lib/dateUtils';

const mockFrom = jest.fn();
jest.mock('../lib/supabase', () => ({ supabase: { from: (...args: unknown[]) => mockFrom(...args) } }));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));

type RecordRow = {
  user_id: string; workout_date: string; activity_type: string; steps: number; duration_minutes: number;
  source?: string;
};
let rows: RecordRow[];
let offline = false;
const start = new Date(2026, 10, 22, 23, 59, 55);

function query() {
  let values = [...rows];
  let field: 'steps' | 'duration_minutes';
  const builder = {
    select: (key: typeof field) => { field = key; return builder; },
    eq: (key: keyof RecordRow, value: string) => { values = values.filter(r => r[key] === value); return builder; },
    neq: (key: keyof RecordRow, value: string) => { values = values.filter(r => r[key] !== value); return builder; },
    in: (key: 'activity_type', types: string[]) => { values = values.filter(r => types.includes(r[key])); return builder; },
    gt: (key: typeof field, n: number) => { values = values.filter(r => r[key] > n); return builder; },
    gte: (key: typeof field, n: number) => { values = values.filter(r => r[key] >= n); return builder; },
    order: (key: typeof field, options: { ascending: boolean }) => {
      values.sort((a, b) => (a[key] - b[key]) * (options.ascending ? 1 : -1)); return builder;
    },
    limit: (n: number) => { values = values.slice(0, n); return builder; },
    maybeSingle: async () => ({ data: values.length ? { [field]: values[0][field] } : null, error: offline ? Error('offline') : null }),
  };
  return builder;
}

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(start);
  rows = [];
  offline = false;
  mockFrom.mockReset().mockImplementation(query);
});
afterEach(() => jest.useRealTimers());

it('reads the signed-in member’s local day, ignores duplicate totals and counts the longest single workout', async () => {
  const row = { user_id: 'u', workout_date: toLocalDate(start), activity_type: 'walk', steps: 6300, duration_minutes: 10 };
  rows = [row, { ...row }, { ...row, user_id: 'other', steps: 9000, duration_minutes: 30 },
    { ...row, workout_date: '2026-11-21', steps: 8000, duration_minutes: 45 }, { ...row, activity_type: 'run', steps: 9000, duration_minutes: 12 },
    { ...row, source: 'strava', steps: 10000, duration_minutes: 60 }];
  const refreshStreak = jest.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useDailyStreakProgress('u', refreshStreak));
  await act(async () => {});
  expect(result.current.activity).toEqual({ steps: 6300, longestMinutes: 12 });
  await act(async () => { DeviceEventEmitter.emit(NATIVE_ACTIVITY_SYNCED, 'other'); });
  expect(refreshStreak).toHaveBeenCalledTimes(1);
  rows.push({ ...row, steps: 7500, duration_minutes: 20 });
  await act(async () => { DeviceEventEmitter.emit(NATIVE_ACTIVITY_SYNCED, 'u'); });
  expect(result.current.activity).toEqual({ steps: 7500, longestMinutes: 20 });
  offline = true;
  await act(async () => { await result.current.refresh(); });
  expect(result.current.error).toBe(true);
  expect(result.current.activity).toEqual({ steps: 7500, longestMinutes: 20 });
  await act(async () => { jest.advanceTimersByTime(5000); });
  expect(result.current.today).toBe('2026-11-23');
  expect(result.current.activity).toBeNull();
  offline = false;
  await act(async () => { await result.current.refresh(); });
  expect(result.current.activity).toEqual({ steps: null, longestMinutes: 0 });
});

it('shows a failed read as unavailable and recovers on retry', async () => {
  offline = true;
  const refreshStreak = jest.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useDailyStreakProgress('u', refreshStreak));
  await act(async () => {});
  expect(result.current.error).toBe(true);
  expect(result.current.activity).toBeNull();
  offline = false;
  await act(async () => { await result.current.refresh(); });
  expect(result.current.error).toBe(false);
  expect(result.current.activity).toEqual({ steps: null, longestMinutes: 0 });
});
