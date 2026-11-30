import React from 'react';
import { Alert, Share } from 'react-native';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import LeaderboardScreen from '../screens/LeaderboardScreen';

const mockFrom = jest.fn();
const mockRpc = jest.fn();
jest.mock('../lib/supabase', () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args), rpc: (...args: unknown[]) => mockRpc(...args) },
}));
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'me', username: 'runner', total_points: 87 } }) }));
jest.mock('../hooks/useStreaks', () => ({ useStreaks: () => ({ streak: { current_streak: 2 } }) }));
jest.mock('../hooks/useLeague', () => ({
  useLeague: () => ({ myTier: 'bronze', myRank: 3, members: [{ user_id: 'me', weekly_points: 17 }] }),
}));
jest.mock('../hooks/useLeaderboard', () => ({
  useLeaderboard: () => ({
    following: new Set(), myGlobalRank: 12, myWeeklyRank: null, weeklyBoard: [], globalBoard: [],
    friendsBoard: [{ id: 'other', total_points: 100 }, { id: 'me', total_points: 87 }],
    fetchGlobal: jest.fn(), fetchFriends: jest.fn(), fetchWeekly: jest.fn(),
  }),
}));
jest.mock('../components/LeagueTab', () => ({ LeagueTab: () => null }));
jest.mock('../components/RankingsTab', () => ({ RankingsTab: () => null }));

function renderLeaderboard() {
  return render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 },
    insets: { top: 0, left: 0, right: 0, bottom: 0 } }}><LeaderboardScreen /></SafeAreaProvider>);
}

it('shares league points and the selected World, Friends and Local rankings', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction });
  mockRpc.mockResolvedValue({ data: { country: { code: 'IS', name: 'Iceland' }, rows: [], myRank: 121 }, error: null });
  try {
    renderLeaderboard();
    async function shareCurrent() {
      await act(async () => { fireEvent.press(screen.getByLabelText('Share your ranking')); });
      return (share.mock.calls.at(-1)![0] as { message: string }).message;
    }
    expect(await shareCurrent()).toContain('17 points this week\nRanked #3 in Bronze League');
    fireEvent.press(screen.getByRole('tab', { name: /Friends/ }));
    expect(await shareCurrent()).toContain('87 points all-time\nRanked #2 among friends');
    fireEvent.press(screen.getByRole('tab', { name: /All-time/ }));
    expect(await shareCurrent()).toContain('Ranked #12 globally');
    expect(screen.queryByRole('tab', { name: /Week/ })).toBeNull();
    fireEvent.press(screen.getByRole('tab', { name: /Local/ }));
    expect(await screen.findByRole('header', { name: 'Iceland · All-time' })).toBeTruthy();
    expect(await shareCurrent()).toContain('87 points all-time\nRanked #121 in Iceland');
  } finally { share.mockRestore(); }
});

it('joins and leaves the Local board with an explicit country choice', async () => {
  let selected: string | null = null;
  mockRpc.mockImplementation(async (fn: string, args?: { p_country_code: string | null }) => {
    if (fn === 'get_leaderboard_countries') return { data: [{ code: 'IS', name: 'Iceland' }, { code: 'SE', name: 'Sweden' }], error: null };
    if (fn === 'set_leaderboard_country') { selected = args?.p_country_code ?? null; return { error: null }; }
    return { data: selected ? { country: { code: selected, name: 'Iceland' }, rows: [], myRank: 1 } : null, error: null };
  });

  renderLeaderboard();
  fireEvent.press(screen.getByRole('tab', { name: /Local/ }));
  fireEvent.press(await screen.findByRole('button', { name: 'Choose a country' }));
  await screen.findByRole('button', { name: 'Sweden' });
  fireEvent.changeText(screen.getByLabelText('Search countries'), 'ice');
  expect(screen.queryByRole('button', { name: 'Sweden' })).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Iceland' }));
  expect(await screen.findByRole('header', { name: 'Iceland · All-time' })).toBeTruthy();
  expect(mockRpc).toHaveBeenCalledWith('set_leaderboard_country', { p_country_code: 'IS' });
  fireEvent.press(screen.getByRole('button', { name: 'Change country' }));
  fireEvent.press(await screen.findByRole('button', { name: 'Leave local leaderboard' }));
  expect(await screen.findByRole('button', { name: 'Choose a country' })).toBeTruthy();
  expect(mockRpc).toHaveBeenCalledWith('set_leaderboard_country', { p_country_code: null });
});

it('keeps follow state unchanged when the server rejects a follow or unfollow', async () => {
  const { useLeaderboard } = jest.requireActual<typeof import('../hooks/useLeaderboard')>('../hooks/useLeaderboard');
  const failure = { error: { code: 'offline' } };
  const insert = jest.fn().mockResolvedValueOnce(failure).mockResolvedValueOnce({ error: null });
  const select = { eq: jest.fn().mockResolvedValue({ data: [], error: null }) };
  const deletion = { eq: jest.fn().mockReturnThis(), then: (done: (value: object) => void) => done(failure) };
  mockFrom.mockReturnValue({ select: () => select, insert, delete: () => deletion });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    const hook = renderHook(() => useLeaderboard('me'));
    await act(async () => {});
    await act(async () => { await hook.result.current.follow('friend'); });
    expect(hook.result.current.following.has('friend')).toBe(false);
    await act(async () => { await hook.result.current.follow('friend'); });
    expect(hook.result.current.following.has('friend')).toBe(true);
    await act(async () => { await hook.result.current.unfollow('friend'); });
    expect(hook.result.current.following.has('friend')).toBe(true);
    expect(alert).toHaveBeenCalledTimes(2);
  } finally { alert.mockRestore(); }
});
