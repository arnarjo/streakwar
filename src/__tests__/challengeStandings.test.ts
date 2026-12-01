import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { useChallengeStandings } from '../hooks/useChallengeStandings';
import { supabase } from '../lib/supabase';

jest.mock('react-native/Libraries/AppState/AppState', () => ({
  __esModule: true, default: { currentState: 'active', addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
}));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
jest.mock('../lib/supabase', () => ({ supabase: { from: jest.fn(), channel: jest.fn() } }));

it('pages through 1,000 competitors, preserves personal standing and bounds reads during 1,000 score changes', async () => {
  jest.useFakeTimers();
  const state = jest.spyOn(AppState, 'addEventListener');
  const players = Array.from({ length: 1000 }, (_, i) => ({
    id: i.toString().padStart(4, '0'), score: 1000 - Math.floor(i / 2), joined_at: i % 2, user_id: 'person-' + i,
  }));
  const ranges: number[][] = [];
  let personalReads = 0;
  const board = () => [...players].sort((a, b) =>
    b.score - a.score || a.joined_at - b.joined_at || a.id.localeCompare(b.id));
  (supabase.from as jest.Mock).mockImplementation((table: string) => {
    expect(table).toBe('challenge_participants');
    const orders: string[] = [];
    const query = {
      select: () => query,
      eq: () => query,
      order: (column: string) => { orders.push(column); return query; },
      range: async (start: number, end: number) => {
        expect(orders).toEqual(['score', 'joined_at', 'id']);
        ranges.push([start, end]);
        return { data: board().slice(start, end + 1), count: players.length };
      },
      maybeSingle: async () => {
        personalReads++;
        return { data: { rank: board().findIndex(p => p.user_id === 'person-999') + 1, score: players[999].score } };
      },
    };
    return query;
  });
  const hook = renderHook(({ enabled }: { enabled: boolean }) => useChallengeStandings('race', 'person-999', enabled),
    { initialProps: { enabled: true } });
  try {
    await act(async () => {});
    expect(hook.result.current.snapshot?.mine?.rank).toBe(1000);
    expect(hook.result.current.snapshot?.total).toBe(1000);
    const seen = new Set<string>();
    for (let page = 0; page < 20; page++) {
      if (page) await act(async () => hook.result.current.setPage(page));
      const snapshot = hook.result.current.snapshot!;
      expect(snapshot.number).toBe(page);
      expect(snapshot.rows).toHaveLength(50);
      snapshot.rows.forEach(p => seen.add(p.user_id));
    }
    expect(seen.size).toBe(1000);
    expect(ranges[19]).toEqual([950, 999]);

    // Rank changes arrive in the DB while this screen is open.
    players.forEach((p, i) => { p.score = i; });
    expect(supabase.channel).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(29_999); });
    expect(ranges).toHaveLength(20);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(ranges).toHaveLength(21);
    expect(personalReads).toBe(21);
    expect(hook.result.current.snapshot?.mine?.rank).toBe(1);
    const handleState = state.mock.calls[state.mock.calls.length - 1][1];
    await act(async () => { handleState('background'); jest.advanceTimersByTime(90_000); });
    expect(ranges).toHaveLength(21);
    await act(async () => { handleState('active'); });
    expect(ranges).toHaveLength(22);
    await act(async () => hook.rerender({ enabled: false }));
    await act(async () => { jest.advanceTimersByTime(90_000); });
    expect(ranges).toHaveLength(22);
  } finally { hook.unmount(); state.mockRestore(); jest.useRealTimers(); }
});
