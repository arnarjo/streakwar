import React from 'react';
import { Alert, AppState, Image, ImageBackground, Platform, Share, StyleSheet, TextInput } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import HomeScreen from '../screens/HomeScreen';
import ConnectDevicesScreen from '../screens/ConnectDevicesScreen';
import { toLocalDate } from '../lib/dateUtils';
import type { FitnessChallenge, UserStreak, WorkoutPost } from '../types/database';
import type { StreakFreezeOffer } from '../lib/streakFreeze';

const mockNavigate = jest.fn();
const mockRefresh = jest.fn();
const mockConnectNative = jest.fn();
const mockOpenSettings = jest.fn();
const mockSyncNow = jest.fn();
let mockConnectionStatus = 'ready';
let mockLastSync: string | null = null;
let mockFrozen = false;
let mockDeviceConnected = true;
const mockFetchComments = jest.fn();
const mockAddComment = jest.fn();
let mockFeed: WorkoutPost[] = [];
let mockSynced: WorkoutPost[] = [];
let mockStreak: UserStreak | null = null;
let mockCreatedAt = '2020-01-01T12:00:00Z';
let mockChallenges: FitnessChallenge[] = [];
let mockCheckedIn = false;
let mockDaily: { steps: number | null; longestMinutes: number } | null = null;
let mockProgressError = false;
let mockFreezeOffer: StreakFreezeOffer | null = null;
let mockIsPro = false;
let mockBillingAvailable = true;
const mockConfirmFreeze = jest.fn();
const mockPurchase = jest.fn();
const mockRestore = jest.fn();
const mockCreateTeam = jest.fn();

jest.mock('../../assets/home-in-progress.jpg', () => 101);
jest.mock('../../assets/home-complete.jpg', () => 102);

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('../lib/supabase', () => ({
  supabase: { from: () => ({ select: () => ({ eq: async () => ({ data: [] }) }) }) },
}));
jest.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ profile: { id: 'runner', full_name: 'Alex Runner', total_points: 25, created_at: mockCreatedAt }, refreshProfile: mockRefresh }),
}));
jest.mock('../hooks/useWorkoutFeed', () => ({
  useWorkoutFeed: (_userId: string, options?: { syncedThrough?: string | null }) => {
    if (!options) return { feed: mockFeed, loading: false, fetchFeed: mockRefresh, fetchComments: mockFetchComments, addComment: mockAddComment };
    const days = [...new Set(mockSynced.map(p => p.workout_date))].sort().reverse()
      .filter(day => !options.syncedThrough || day <= options.syncedThrough);
    return { feed: mockSynced.filter(p => p.workout_date === days[0]), earlierDay: days[1],
      loading: false, fetchFeed: mockRefresh };
  },
}));
jest.mock('../hooks/useFitnessChallenges', () => ({
  useFitnessChallenges: () => ({ myChallenges: mockChallenges, refresh: mockRefresh, createCooperativeChallenge: mockCreateTeam }),
}));
jest.mock('../hooks/useCooperativeProgress', () => ({
  useCooperativeProgress: () => ({
    players: mockChallenges.length ? [{ user_id: 'runner', name: 'Alex', active_days: mockCheckedIn ? 1 : 0 }] : null,
    checkedInToday: mockCheckedIn, refresh: mockRefresh,
  }),
}));
jest.mock('../hooks/useStreaks', () => ({
  useStreaks: () => ({ streak: mockStreak, frozenToday: mockFrozen, refreshStreak: mockRefresh,
    freezeOffer: mockFreezeOffer, freezeStreak: mockConfirmFreeze }),
}));
jest.mock('../hooks/usePremium', () => ({
  usePremium: () => ({ isPro: mockIsPro, isAlphaPro: mockIsPro && !mockBillingAvailable,
    billingAvailable: mockBillingAvailable, offering: { monthly: null, yearly: null },
    purchase: mockPurchase, restore: mockRestore, FREE_MAX_CHALLENGES: 2 }),
}));
jest.mock('../hooks/useDailyStreakProgress', () => ({
  useDailyStreakProgress: () => ({
    today: require('../lib/dateUtils').toLocalDate(new Date()), activity: mockDaily,
    error: mockProgressError, refresh: mockRefresh,
  }),
}));
jest.mock('../hooks/useLeaderboard', () => ({
  useLeaderboard: () => ({ fetchWeekly: mockRefresh }),
}));
jest.mock('../hooks/useLeague', () => ({
  useLeague: () => ({ members: [], myRank: null }),
}));
jest.mock('../hooks/useHealthSync', () => ({
  PROVIDER_META: {
    health_connect: { label: 'Health Connect', icon: '💚' },
    strava: { label: 'Strava', icon: '🟠' },
  },
  useHealthSync: () => ({
    nativeProvider: 'health_connect',
    connections: [
      { provider: 'strava', is_active: true, last_synced_at: '2050-01-01T12:00:00Z' },
      { provider: 'health_connect', is_active: mockDeviceConnected, last_synced_at: mockLastSync },
    ],
    connectionStatus: mockConnectionStatus, syncing: false, syncNow: mockSyncNow, refresh: mockRefresh,
    isConnected: (provider: string) => mockDeviceConnected && provider === 'health_connect',
    connectNative: mockConnectNative,
  }),
}));
jest.mock('../lib/healthConnect', () => ({ openHealthConnectPermissions: () => mockOpenSettings() }));

function ScreenFrame({ children }: React.PropsWithChildren) {
  return (
    <SafeAreaProvider initialMetrics={{
      frame: { x: 0, y: 0, width: 360, height: 800 },
      insets: { top: 24, left: 0, right: 0, bottom: 0 },
    }}>
      {children}
    </SafeAreaProvider>
  );
}

function renderScreen(component: React.ReactElement) {
  return render(component, { wrapper: ScreenFrame });
}

function homePhoto() {
  return screen.UNSAFE_getByType(ImageBackground).props.source;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCreatedAt = '2020-01-01T12:00:00Z';
  mockStreak = null;
  mockFeed = [];
  mockSynced = [];
  mockChallenges = [];
  mockCheckedIn = false;
  mockDaily = null;
  mockProgressError = false;
  mockDeviceConnected = true;
  mockConnectionStatus = 'ready';
  mockLastSync = null;
  mockFrozen = false;
  mockFreezeOffer = null;
  mockIsPro = false;
  mockBillingAvailable = true;
});

afterEach(() => jest.restoreAllMocks());

it.each([[true, 'Go Pro'], [false, 'About Pro']] as const)('opens the Free/Pro comparison from Home (billing %s)', async (billing, label) => {
  mockBillingAvailable = billing;
  renderScreen(<HomeScreen />);
  fireEvent.press(screen.getByText(label));
  expect(screen.getByText('Free')).toBeTruthy();
  expect(screen.getByText('Pro')).toBeTruthy();
  expect(mockPurchase).not.toHaveBeenCalled();
  await act(async () => {});
});

it('waits for a choice before protecting today', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockIsPro = true;
  mockFreezeOffer = { kind: 'protect', days: 1, credits: 1, streakDays: 8, firstDate: '2026-11-22', lastDate: '2026-11-22' };
  mockConfirmFreeze.mockResolvedValue(true);
  renderScreen(<HomeScreen />);
  expect(alert).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Protect today’s streak'));
  const actions = alert.mock.calls[0][2];
  expect(actions?.map(action => action.text)).toEqual(['Save for later', 'Use 1 freeze']);
  expect(mockConfirmFreeze).not.toHaveBeenCalled();
  await act(async () => { await actions?.[1].onPress?.(); });
  expect(mockConfirmFreeze).toHaveBeenCalledWith(mockFreezeOffer);
  expect(alert).toHaveBeenLastCalledWith('Streak protected!', 'Today is covered.');
});

it('offers recovery on Home once and leaves it available after dismissing the popup', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockIsPro = true;
  mockFreezeOffer = { kind: 'recover', days: 2, credits: 2, streakDays: 8, firstDate: '2026-11-20', lastDate: '2026-11-21' };
  const { rerender } = renderScreen(<HomeScreen />);
  expect(alert.mock.calls[0][0]).toBe('Restore your streak?');
  expect(alert.mock.calls[0][2]?.map(action => action.text)).toEqual(['Save for later', 'Use 2 freezes']);
  alert.mock.calls[0][2]?.[0].onPress?.();
  rerender(<HomeScreen />);
  expect(alert).toHaveBeenCalledTimes(1);
  expect(mockConfirmFreeze).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Restore your streak'));
  expect(alert).toHaveBeenCalledTimes(2);
  await act(async () => {});
});

it('greets someone who signed up in the last day by name', async () => {
  mockCreatedAt = new Date(Date.now() - 60_000).toISOString();
  renderScreen(<HomeScreen />);
  expect(screen.getByRole('header', { name: 'You’re in, Alex!' })).toBeTruthy();
  await act(async () => {});
});

it('welcomes a signed-in member and offers a workout and device setup even with no streak or feed', () => {
  renderScreen(<HomeScreen />);

  expect(screen.getByRole('header', { name: /Good (morning|afternoon|evening), Alex/ })).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Ready to move?' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Log workout' }));
  fireEvent.press(screen.getByRole('button', { name: /Activity sources/ }));
  expect(mockNavigate.mock.calls).toEqual([['LogWorkout'], ['ConnectDevices']]);
});

it.each([
  [6300, 12, '1,200 steps to go', 'Longest workout: 12 / 20 min'],
  [7499, 19, '1 step to go', 'Longest workout: 19 / 20 min'],
  [7500, 0, '✓ Step goal reached', 'No workout recorded today'],
  [8000, 24, '✓ Step goal reached', '✓ 24-minute workout completed'],
  [300, 20, 'Daily steps', '✓ 20-minute workout completed'],
] as const)('shows the daily streak paths for %i steps and a %i-minute workout', (steps, longestMinutes, stepText, workoutText) => {
  mockDaily = { steps, longestMinutes };
  const met = steps >= 7500 || longestMinutes >= 20;
  if (met) mockStreak = {
    user_id: 'runner', current_streak: 3, longest_streak: 4, last_active_date: toLocalDate(new Date()),
    updated_at: new Date().toISOString(),
  };
  renderScreen(<HomeScreen />);
  expect(!!screen.queryByText('7,500 steps or one 20-minute workout.')).toBe(!met);
  if (met) {
    expect(screen.getByText('You did it, Alex!')).toBeTruthy();
    expect(screen.queryByText(/steps? to go/)).toBeNull();
    const reason = steps >= 7500 && longestMinutes >= 20 ? 'You reached 7,500 steps and logged a 24-minute workout.'
      : steps >= 7500 ? 'You reached 7,500 steps. Today’s streak is secure.' : 'Your 20-minute workout secured today’s streak.';
    expect(screen.getByText(reason)).toBeTruthy();
  }
  expect(screen.getByText(stepText)).toBeTruthy();
  expect(screen.getByText(workoutText)).toBeTruthy();
  expect(!!screen.queryByText('✓ Streak secured for today')).toBe(met);
  expect(homePhoto()).toBe(met ? require('../../assets/home-complete.jpg') : require('../../assets/home-in-progress.jpg'));
});

it('changes the photo on the open Home screen when today’s activity and streak are both confirmed', () => {
  const today = toLocalDate(new Date());
  const before = require('../../assets/home-in-progress.jpg');
  const after = require('../../assets/home-complete.jpg');
  mockStreak = { user_id: 'runner', current_streak: 2, longest_streak: 2, last_active_date: today, updated_at: new Date().toISOString() };
  mockDaily = { steps: 7499, longestMinutes: 19 };
  mockFrozen = true;
  const { rerender } = renderScreen(<HomeScreen />);
  expect(homePhoto()).toBe(before);
  expect(screen.getByText('A streak freeze protected your streak today.')).toBeTruthy();
  expect(screen.queryByText(/workout secured today/)).toBeNull();
  mockFrozen = false;
  mockStreak = { ...mockStreak, last_active_date: '2000-01-01' };
  mockDaily = { steps: 7500, longestMinutes: 19 };
  rerender(<HomeScreen />);
  expect(homePhoto()).toBe(before);
  mockStreak = { ...mockStreak, last_active_date: today };
  rerender(<HomeScreen />);
  expect(homePhoto()).toBe(after);
});

it('shows an error, a loading state and an unconfirmed goal without claiming the streak', () => {
  mockProgressError = true;
  const { unmount } = renderScreen(<HomeScreen />);
  fireEvent.press(screen.getByText('Couldn’t load today’s progress. Try again'));
  expect(mockRefresh).toHaveBeenCalled();
  unmount();
  mockProgressError = false;
  const loading = renderScreen(<HomeScreen />);
  expect(screen.getByText('Checking today’s recorded activity…')).toBeTruthy();
  expect(screen.queryByText(/steps to go/)).toBeNull();
  loading.unmount();
  mockDaily = { steps: null, longestMinutes: 20 };
  renderScreen(<HomeScreen />);
  expect(screen.getByText('No steps recorded yet')).toBeTruthy();
  expect(screen.getByText('Goal met · awaiting streak confirmation')).toBeTruthy();
  expect(screen.queryByText('✓ Streak secured for today')).toBeNull();
});

it('fits the bundled Home photo to the card even when Android supplies the full JPEG dimensions', () => {
  renderScreen(<HomeScreen />);
  const photo = screen.UNSAFE_getAllByType(Image).find(image =>
    image.props.source === require('../../assets/home-in-progress.jpg'),
  );
  expect(photo).toBeDefined();
  expect(photo!.props.resizeMode).toBe('cover');
  // Android prepends the asset dimensions to the supplied image styles.
  const frame = StyleSheet.flatten([{ width: 1100, height: 733 }, photo!.props.style]);
  expect(frame).toMatchObject({ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 });
  expect(frame.width).toBeUndefined();
  expect(frame.height).toBeUndefined();
});

it('collapses four walks from yesterday, keeps shared posts visible and opens earlier synced days', async () => {
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const older = new Date(yesterday);
  older.setDate(yesterday.getDate() - 2);
  mockStreak = {
    user_id: 'runner', current_streak: 6, longest_streak: 6,
    last_active_date: toLocalDate(now), updated_at: now.toISOString(),
  };
  mockSynced = Array.from({ length: 5 }, (_, index): WorkoutPost => ({
    id: String(index), user_id: 'runner', activity_type: 'walk', source: 'health_connect',
    caption: `Walk ${index + 1}`, workout_date: toLocalDate(index === 4 ? older : yesterday), posted_at: now.toISOString(),
    challenge_id: null, external_activity_id: null, parent_workout_id: null, media_type: null, media_url: null, calories: null,
    steps: null, points_awarded: 1, duration_minutes: 11, distance_km: 0.7875426211255145,
  }));
  mockFeed = Array.from({ length: 6 }, (_, i) => ({
    ...mockSynced[0], id: 'share-' + i, source: 'manual', caption: 'Team workout ' + i,
  }));
  renderScreen(<HomeScreen />);

  expect(screen.getByRole('header', { name: 'Your streak is secure.' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'View my week' }));
  expect(mockNavigate).toHaveBeenCalledWith('WeeklyRecap', { week: 'current' });
  expect(screen.getByText('1 day to your 7-day milestone')).toBeTruthy();
  const summary = screen.getByLabelText(/Your synced activity. Yesterday. Health Connect. 4 walks · 3.15 km · 44 min/);
  expect(screen.getByText('Team workout 0')).toBeTruthy();
  expect(screen.queryByText('Walk 1')).toBeNull();
  fireEvent.press(summary);
  expect(screen.getByText('Walk 4')).toBeTruthy();
  fireEvent.press(screen.getByText('Earlier day'));
  expect(screen.getByText('Walk 5')).toBeTruthy();
  expect(screen.queryByText('Walk 1')).toBeNull();
  fireEvent.press(screen.getByText('Newer day'));
  expect(screen.getByText('Walk 1')).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/Your synced activity/));
  expect(screen.queryByText('Walk 4')).toBeNull();
  expect(screen.queryByText('Team workout 5')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByText(/Show earlier activity/)); });
  expect(screen.getByText('Team workout 5')).toBeTruthy();
  expect(screen.queryByText(/Show earlier activity/)).toBeNull();
});

it('celebrates the milestone earned today before showing the next target', async () => {
  const now = new Date();
  mockStreak = { user_id: 'runner', current_streak: 7, longest_streak: 7, last_active_date: toLocalDate(now), updated_at: now.toISOString() };
  renderScreen(<HomeScreen />);
  await act(async () => {});
  expect(screen.getByText('7-day milestone reached today!')).toBeTruthy();
  expect(screen.queryByText('7 days to your 14-day milestone')).toBeNull();
});

it('sets a reachable next day from yesterday’s walks and keeps older shared workouts in history', async () => {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const day = toLocalDate(yesterday);
  mockStreak = { user_id: 'runner', current_streak: 2, longest_streak: 2, last_active_date: day, updated_at: yesterday.toISOString() };
  const walk: WorkoutPost = {
    id: 'walk', user_id: 'runner', activity_type: 'walk', source: 'health_connect', challenge_id: null,
    workout_date: day, posted_at: yesterday.toISOString(), duration_minutes: 88, distance_km: 4.17,
    points_awarded: 1, external_activity_id: null, parent_workout_id: null, media_type: null, media_url: null, steps: null, calories: null, caption: null,
  };
  mockSynced = [walk];
  mockFeed = [{ ...walk, id: 'old', source: 'manual', posted_at: '2020-01-01T12:00:00Z', caption: 'My old workout' }];
  renderScreen(<HomeScreen />);
  expect(screen.getByRole('header', { name: 'Make it 3 days.' })).toBeTruthy();
  expect(screen.getByText(/You walked 4.17 km yesterday/)).toBeTruthy();
  expect(screen.queryByText('My old workout')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'View workout history' })); });
  expect(screen.getByText('My old workout')).toBeTruthy();
});

it('opens the right Together workout from Home and prioritizes progress after a check-in', () => {
  const today = toLocalDate(new Date());
  mockChallenges = [{
    id: 'team', name: 'Morning Movers', cooperative_goal_days: 3, status: 'active',
    start_date: today, end_date: today, invite_code: 'ABCDEFGHIJKL',
  } as FitnessChallenge];
  const { rerender } = renderScreen(<HomeScreen />);
  expect(screen.getByText('Morning Movers')).toBeTruthy();
  expect(screen.getByText('3 active days each')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Log team workout' }));
  expect(mockNavigate).toHaveBeenLastCalledWith('LogWorkout', {
    challengeId: 'team', challengeName: 'Morning Movers', cooperativeGoal: 3,
    challengeDates: { start: today, end: today },
  });

  mockCheckedIn = true;
  rerender(<HomeScreen />);
  expect(screen.getByText('Team check-in complete.')).toBeTruthy();
  expect(homePhoto()).toBe(require('../../assets/home-in-progress.jpg'));
  fireEvent.press(screen.getByRole('button', { name: 'See team progress' }));
  expect(mockNavigate).toHaveBeenLastCalledWith('ChallengeDetail', { challengeId: 'team', challengeName: 'Morning Movers' });
});

describe('after a Together week ends', () => {
  const day = (offset: number) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return toLocalDate(date);
  };
  const week = (id: string, end: number, extra: Partial<FitnessChallenge> = {}) => ({
    id, name: id, cooperative_goal_days: 3, status: end < 0 ? 'completed' : 'active', participant_count: 2,
    created_by: 'runner', start_date: day(end - 6), end_date: day(end), invite_code: 'OLDCODEOLDCO', ...extra,
  } as FitnessChallenge);
  const restart = () => screen.queryByRole('button', { name: 'Another week together' });
  let alerts: jest.SpyInstance;
  let share: jest.SpyInstance;
  const choose = async (text: string) => {
    fireEvent.press(restart()!);
    const options = alerts.mock.calls.at(-1)?.[2] as { text: string; onPress?: () => void }[];
    await act(async () => { options.find(option => option.text === text)?.onPress?.(); });
  };

  beforeEach(() => {
    alerts = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
  });
  afterEach(() => { alerts.mockRestore(); share.mockRestore(); });

  it('keeps the result on Home and shares the code of a new week, only after a confirmation', async () => {
    mockChallenges = [week('Morning Movers', -1)];
    mockCreateTeam.mockResolvedValue({ error: null, challenge: { name: 'Morning Movers', invite_code: 'NEWCODENEWCO' } });
    renderScreen(<HomeScreen />);
    expect(screen.getByText('Morning Movers')).toBeTruthy();
    expect(screen.getByText('Week ended')).toBeTruthy();
    expect(screen.queryByText('Invite a friend')).toBeNull();
    expect(screen.getByRole('button', { name: 'Log workout' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Log team workout' })).toBeNull();

    await choose('Cancel');
    expect(mockCreateTeam).not.toHaveBeenCalled();
    await choose('Start new week');
    expect(mockCreateTeam.mock.calls).toEqual([['Morning Movers', day(0)]]);
    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0][0].message).toContain('NEWCODENEWCO');
  });

  it('sends a friend who already has a code to the join button instead of starting a second week', async () => {
    mockChallenges = [week('Morning Movers', -1)];
    renderScreen(<HomeScreen />);
    await choose('I have a code');
    expect(mockNavigate).toHaveBeenLastCalledWith('Challenges');
    expect(mockCreateTeam).not.toHaveBeenCalled();
  });

  it('starts one week when the button is pressed again before the first is ready', async () => {
    mockChallenges = [week('Morning Movers', -1)];
    let finish = (_result: unknown) => {};
    mockCreateTeam.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    renderScreen(<HomeScreen />);
    await choose('Start new week');
    fireEvent.press(screen.getByRole('button', { name: 'Starting...' }));
    expect(alerts).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ error: 'Could not create', challenge: null }); });
    expect(mockCreateTeam).toHaveBeenCalledTimes(1);
    expect(alerts).toHaveBeenLastCalledWith('Could not start another week', 'Could not create');
    expect(share).not.toHaveBeenCalled();
    expect(restart()).toBeTruthy();
  });

  it('stays for seven days, only for a pair, and gives way to a newer week', () => {
    mockChallenges = [week('Seven', -7)];
    const { rerender } = renderScreen(<HomeScreen />);
    expect(restart()).toBeTruthy();
    for (const challenges of [
      [week('Eight', -8)],
      [week('Alone', -1, { participant_count: 1 })],
      [week('Old', -1), week('Now', 6, { participant_count: 1 })],
      [week('Old', -1), week('Tomorrow', 7, { participant_count: 1 })],
    ]) {
      mockChallenges = challenges;
      rerender(<HomeScreen />);
      expect(restart()).toBeNull();
    }
    mockChallenges = [week('Old', -1), week('Now', 6, { participant_count: 1 })];
    rerender(<HomeScreen />);
    expect(screen.getByText('Now')).toBeTruthy();
    expect(screen.queryByText('Old')).toBeNull();
  });

  it('keeps the free hosting limit', async () => {
    mockChallenges = [week('Morning Movers', -1),
      ...['a', 'b'].map(id => week(id, 6, { cooperative_goal_days: null }))];
    renderScreen(<HomeScreen />);
    fireEvent.press(screen.getByText('Go Pro'));
    expect(screen.queryByText(/You can host 2/)).toBeNull();
    await choose('Start new week');
    expect(mockCreateTeam).not.toHaveBeenCalled();
    expect(screen.getByText('You can host 2 active or upcoming challenges on the free plan.')).toBeTruthy();
  });
});

it('sends a preset from the signed-in feed and hides legacy free text', async () => {
  mockFeed = [{ id: 'post', user_id: 'friend', source: 'manual', activity_type: 'walk',
    posted_at: new Date().toISOString(), workout_date: toLocalDate(new Date()) } as WorkoutPost];
  mockFetchComments.mockResolvedValueOnce([{ id: 'old', content: 'Legacy custom reply' }])
    .mockResolvedValue([{ id: 'cheer', user_id: 'runner', content: 'Nice work!' }]);
  mockAddComment.mockResolvedValue({ error: null });
  renderScreen(<HomeScreen />);
  fireEvent.press(screen.getByLabelText('Workout cheers, 0'));
  await screen.findByText('No cheers yet.');
  expect(screen.UNSAFE_queryAllByType(TextInput)).toHaveLength(0);
  expect(screen.queryByText('Legacy custom reply')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Nice work!' }));
  expect(await screen.findByText('Cheer sent!')).toBeTruthy();
  expect(mockAddComment.mock.calls).toEqual([['post', 'Nice work!']]);
  expect(screen.getAllByText('Nice work!')).toHaveLength(2);
  fireEvent.press(screen.getByLabelText('Close cheers'));
  expect(screen.queryByRole('header', { name: 'Workout cheers' })).toBeNull();
});

it('connects Health Connect from Home with consent and finishes when the member returns from Android settings', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockDeviceConnected = false;
  mockConnectionStatus = 'loading';
  const alerts = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const state = jest.spyOn(AppState, 'addEventListener');
  mockConnectNative.mockResolvedValueOnce({ success: false, needsPermissions: true })
    .mockImplementationOnce(async () => {
      mockDeviceConnected = true;
      return { success: true, message: 'Your latest activity has been synced.' };
    });
  mockOpenSettings.mockResolvedValueOnce(true);
  const { rerender } = renderScreen(<HomeScreen />);
  expect(screen.queryByText('Connect Health Connect')).toBeNull();
  mockConnectionStatus = 'error';
  rerender(<HomeScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(mockRefresh).toHaveBeenCalled();
  expect(screen.queryByText('Connect Health Connect')).toBeNull();
  mockConnectionStatus = 'ready';
  rerender(<HomeScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Connect Health Connect' }));
  expect(mockConnectNative).not.toHaveBeenCalled();
  const options = alerts.mock.calls.at(-1)?.[2];
  expect(options?.map(item => item.text)).toEqual(['Cancel', 'Privacy Policy', 'Continue']);
  await act(async () => { await options?.find(item => item.text === 'Continue')?.onPress?.(); });
  expect(mockOpenSettings).toHaveBeenCalledTimes(1);
  const listeners = state.mock.calls.filter(([event]) => event === 'change').map(([, callback]) => callback);
  await act(async () => { for (const listener of listeners) await listener('active'); });
  expect(mockConnectNative.mock.calls).toEqual([[], [true]]);
  expect(screen.getByRole('button', { name: 'Sync now' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Log workout' })).toBeTruthy();
});

it('shows the last successful Health Connect check and keeps its time after a failed sync', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const alerts = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const { rerender } = renderScreen(<HomeScreen />);
  expect(screen.getByText('No successful sync yet')).toBeTruthy();
  mockLastSync = new Date(2025, 0, 2, 9, 42).toISOString();
  rerender(<HomeScreen />);
  const stamp = 'Last synced Jan 2, 2025 at 09:42';
  expect(screen.getByText(stamp)).toBeTruthy();
  mockSyncNow.mockResolvedValueOnce(null).mockResolvedValueOnce(0);
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Sync now' })); });
  expect(alerts).toHaveBeenCalledWith('Could not sync', expect.any(String));
  expect(screen.getByText(stamp)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Sync now' })); });
  expect(mockSyncNow).toHaveBeenCalledTimes(2);
  expect(alerts).toHaveBeenCalledTimes(1);
  jest.replaceProperty(Platform, 'OS', 'ios');
  rerender(<HomeScreen />);
  expect(screen.queryByText('Health Connect')).toBeNull();
  expect(screen.queryByText('Sync now')).toBeNull();
});

it('shows Android setup guidance without presenting those services as connections', () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  renderScreen(<ConnectDevicesScreen />);

  for (const source of ['Strava', 'Garmin Connect', 'Fitbit / Google Health', 'Samsung Health']) {
    expect(screen.getByRole('button', { name: `Set up ${source} with Health Connect` })).toBeTruthy();
  }
  expect(screen.getByRole('button', { name: 'Disconnect Health Connect' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Connect Strava' })).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Set up Strava with Health Connect' }));
  expect(alert).toHaveBeenCalledWith('Strava', expect.stringContaining('shares limited data'));
});

it.each(['save failed', 'request threw', 'permissions missing'])('can retry connecting a device when %s', async reason => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockDeviceConnected = false;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  if (reason === 'request threw') mockConnectNative.mockRejectedValueOnce(new Error('offline'));
  else mockConnectNative.mockResolvedValueOnce({ success: false, needsPermissions: reason === 'permissions missing', message: reason });
  mockOpenSettings.mockResolvedValueOnce(false);
  renderScreen(<ConnectDevicesScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Connect Health Connect' }));
  const options = alert.mock.calls.at(-1)?.[2];
  await act(async () => { options?.find(option => option.text === 'Continue')?.onPress?.(); });
  expect(mockConnectNative).toHaveBeenCalledTimes(1);
  expect(mockOpenSettings).toHaveBeenCalledTimes(reason === 'permissions missing' ? 1 : 0);
  expect(alert).toHaveBeenLastCalledWith('Could not connect', expect.any(String));
  expect(screen.getByRole('button', { name: 'Connect Health Connect' })).toBeEnabled();
});
