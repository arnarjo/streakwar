import React from 'react';
import { Share } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ProfileScreen from '../screens/ProfileScreen';
import WeeklyRecapScreen from '../screens/WeeklyRecapScreen';
import { WORKOUT_SESSION_FILTER } from '../lib/utils';
import { WeeklyActivity } from '../components/WeeklyActivity';

const mockFilters: unknown[][] = [];
let mockRank: number | null = null;
let mockRouteWeek: string | undefined = 'current';
let mockExtraPage = false;
const mockStats = [
  { external_activity_id: null, steps: null, duration_minutes: 30, distance_km: null },
  { external_activity_id: 'steps_2026-11-20', steps: 2500, duration_minutes: null, distance_km: null },
];
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({ params: { week: mockRouteWeek } }),
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'player', username: 'runner' } }) }));
jest.mock('../hooks/useStreaks', () => ({
  useStreaks: () => ({ streak: null, refreshStreak: mockRefreshStreak }),
}));
const mockRefreshStreak = jest.fn().mockResolvedValue(undefined);
jest.mock('../hooks/useLeague', () => ({ useLeague: () => ({ myRank: mockRank, myTier: 'bronze', members: [] }) }));
jest.mock('../hooks/useAchievements', () => ({ useAchievements: () => ({ achievements: [] }) }));
jest.mock('../hooks/usePremium', () => ({ usePremium: () => ({}) }));
jest.mock('../hooks/useFitnessChallenges', () => ({ useFitnessChallenges: () => ({ myChallenges: [] }) }));
jest.mock('../hooks/useHealthSync', () => ({ useHealthSync: () => ({ connections: [] }) }));
jest.mock('../lib/streakNotification', () => ({ streakReminderPreferenceKey: () => 'test-preference' }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: async () => null }));
jest.mock('../components/UpgradeModal', () => () => null);
jest.mock('../lib/supabase', () => ({
  supabase: { from: () => ({
    select: (columns: string, options?: { head: boolean }) => {
      let offset = 0;
      const query = {
        eq: () => query, lt: () => query,
        gte: (key: string, value: string) => { mockFilters.push([columns, 'gte', key, value]); return query; },
        lte: (key: string, value: string) => { mockFilters.push([columns, 'lte', key, value]); return query; },
        order: () => query, range: (start: number) => { offset = start; return query; },
        is: (...args: unknown[]) => { mockFilters.push([columns, ...args]); return query; },
        neq: (...args: unknown[]) => { mockFilters.push([columns, ...args]); return query; },
        or: (filter: string) => { mockFilters.push([columns, filter]); return query; },
        then: (resolve: (result: object) => void) => Promise.resolve(options?.head
          ? { count: 1 } : { data: columns === 'workout_date' ? [] : mockExtraPage && offset === 0
            ? Array(500).fill(mockStats[0]) : mockStats }).then(resolve),
      };
      return query;
    },
  }) },
}));

function renderScreen(element: React.ReactElement) {
  return render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 800 },
    insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>{element}</SafeAreaProvider>);
}

beforeEach(() => { mockFilters.length = 0; mockRank = null; mockRouteWeek = 'current'; mockExtraPage = false; });

it('counts original sessions in both profile statistics and the activity calendar', async () => {
  renderScreen(<ProfileScreen />);
  await act(async () => {});
  expect(screen.getByRole('header', { name: 'This week' })).toBeTruthy();
  for (const columns of ['*', 'workout_date']) {
    expect(mockFilters).toContainEqual([columns, 'parent_workout_id', null]);
    expect(mockFilters).toContainEqual([columns, WORKOUT_SESSION_FILTER]);
  }
});

it('shows actual counts by local day, separates upcoming days, and browses earlier weeks across New Year', () => {
  const counts = new Map([['2026-12-27', 1], ['2026-12-31', 3], ['2027-01-01', 1]]);
  render(<WeeklyActivity counts={counts} today="2027-01-01" />);
  expect(screen.getByText('2 active days · 4 workouts')).toBeTruthy();
  expect(screen.getByLabelText('Thursday, December 31, 3 workouts')).toBeTruthy();
  expect(screen.getByLabelText('Friday, January 1, 1 workout, today')).toBeTruthy();
  expect(screen.getByLabelText('Saturday, January 2, upcoming')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled();
  fireEvent.press(screen.getByLabelText('Previous week'));
  expect(screen.getByText('1 active day · 1 workout')).toBeTruthy();
  for (let i = 1; i < 12; i++) fireEvent.press(screen.getByLabelText('Previous week'));
  expect(screen.getByRole('button', { name: 'Previous week' })).toBeDisabled();
  expect(screen.getByText('0 active days · 0 workouts')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Next week'));
  expect(screen.getByRole('button', { name: 'Previous week' })).toBeEnabled();
});

it('shares daily step totals without counting them as workouts or inventing a league rank', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction });
  try {
    renderScreen(<WeeklyRecapScreen />);
    fireEvent.press(await screen.findByText(/Share your week/));
    const message = (share.mock.calls[0][0] as { message: string }).message;
    expect(message).toContain('1 workout · 2,500 steps');
    expect(message).toContain('+5 pts');
    expect(message).not.toContain('#');
    expect(mockFilters).toContainEqual(['id', WORKOUT_SESSION_FILTER]);
    expect(mockFilters).toContainEqual(['steps, duration_minutes, distance_km, external_activity_id', 'source', 'strava']);
  } finally { share.mockRestore(); }
});

it.each([
  ['current', '2027-01-04', '2027-01-04', '2026-12-28', '2026-12-28'],
  [undefined, '2026-12-28', '2027-01-03', '2026-12-21', '2026-12-27'],
  ['2026-12-14', '2026-12-14', '2026-12-20', '2026-12-07', '2026-12-13'],
  ['invalid-week', '2026-12-28', '2027-01-03', '2026-12-21', '2026-12-27'],
])('compares matching calendar days across New Year for recap %s', async (mode, start, end, prevStart, prevEnd) => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(new Date(2027, 0, 4, 10).getTime());
  try {
    mockRouteWeek = mode;
    mockExtraPage = true;
    renderScreen(<WeeklyRecapScreen />);
    await act(async () => {});
    expect(screen.getByText('501')).toBeTruthy();
    const metrics = 'steps, duration_minutes, distance_km, external_activity_id';
    expect(mockFilters).toEqual(expect.arrayContaining([
      [metrics, 'gte', 'workout_date', start], [metrics, 'lte', 'workout_date', end],
      ['id', 'gte', 'workout_date', prevStart], ['id', 'lte', 'workout_date', prevEnd],
    ]));
  } finally { clock.mockRestore(); }
});
