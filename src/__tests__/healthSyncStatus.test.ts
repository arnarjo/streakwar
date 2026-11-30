import { act, renderHook } from '@testing-library/react-native';
import { DeviceEventEmitter, Platform } from 'react-native';
import { useHealthSync } from '../hooks/useHealthSync';
import { NATIVE_ACTIVITY_SYNCED } from '../lib/dailyStreak';

const mockLookup = jest.fn();
const mockPoll = jest.fn();
const mockRecord = jest.fn();
jest.mock('../lib/supabase', () => ({
  supabase: { from: () => ({ select: () => ({ eq: mockLookup }) }) },
}));
jest.mock('../lib/healthKit', () => ({}));
jest.mock('../lib/healthConnect', () => ({ pollHealthConnect: (id: string) => mockPoll(id) }));
jest.mock('../lib/backgroundSync', () => ({ recordNativeSync: (id: string) => mockRecord(id) }));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));

it('refreshes the connection after a successful device check, including an empty import, and preserves the last success on failure', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  let stamp = '2026-11-21T09:00:00Z';
  mockLookup.mockImplementation(async () => ({
    data: [{ provider: 'health_connect', is_active: true, last_synced_at: stamp }], error: null,
  }));
  mockRecord.mockImplementation(async (owner: string) => {
    stamp = '2026-11-21T10:00:00Z';
    DeviceEventEmitter.emit(NATIVE_ACTIVITY_SYNCED, owner);
  });
  const { result, rerender } = renderHook(({ id }: { id: string }) => useHealthSync(id), { initialProps: { id: 'a' } });
  await act(async () => {});
  expect(result.current.connectionStatus).toBe('ready');
  expect(result.current.connections[0].last_synced_at).toBe(stamp);
  await act(async () => { DeviceEventEmitter.emit(NATIVE_ACTIVITY_SYNCED, 'b'); });
  expect(mockLookup).toHaveBeenCalledTimes(1);

  mockPoll.mockResolvedValueOnce(0).mockResolvedValueOnce(null);
  await act(async () => { expect(await result.current.syncNow()).toBe(0); });
  expect(mockRecord).toHaveBeenCalledTimes(1);
  expect(result.current.connections[0].last_synced_at).toBe('2026-11-21T10:00:00Z');
  await act(async () => { expect(await result.current.syncNow()).toBeNull(); });
  expect(mockRecord).toHaveBeenCalledTimes(1);
  expect(result.current.connections[0].last_synced_at).toBe(stamp);

  mockLookup.mockResolvedValueOnce({ error: new Error('offline') });
  rerender({ id: 'b' });
  await act(async () => {});
  expect(result.current.connectionStatus).toBe('error');
  expect(result.current.connections).toEqual([]);
});

afterEach(() => jest.restoreAllMocks());
