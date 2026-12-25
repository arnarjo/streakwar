import React from 'react';
import { Alert, ScrollView, Share, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ChallengeDetailScreen from '../screens/ChallengeDetailScreen';
import DiscoverChallengesScreen from '../screens/DiscoverChallengesScreen';
import UpgradeModal from '../components/UpgradeModal';
import { C } from '../theme';
import type { PremiumOffering } from '../hooks/usePremium';

const mockNavigate = jest.fn();
const mockFilters = jest.fn();
const mockRefresh = jest.fn();
const mockToday = new Date().toISOString().slice(0, 10);
const mockTomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const mockCompetitive = {
  id: 'race', name: 'Weekend Movers', status: 'active', is_public: true, is_global: false,
  start_date: '2020-01-01', end_date: '2099-01-01', scoring_modes: ['workouts'], renewal_type: 'none',
  challenge_participants: [{ count: 3 }], max_participants: 20, invite_code: 'RACE42',
};
const mockDetail = jest.fn();
const mockCount = jest.fn();
let mockJustJoined = false;
let mockWorkouts: object[] = [];
let mockUserId = 'Alex';
let mockMine: object = { rank: 1, score: 30 };
let mockRows: object[] = [];
const mockRanked = ['Alex', 'Jamie', 'Sam'].map((name, index) => ({
  id: String(index), user_id: name, rank: index + 1, score: 30 - index * 7,
  profile: { full_name: name, username: name.toLowerCase() },
}));

jest.mock('react-native/Libraries/AppState/AppState', () => ({
  __esModule: true, default: { currentState: 'active', addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useRoute: () => ({ params: { challengeId: 'race', challengeName: 'Weekend Movers', justJoined: mockJustJoined } }),
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('react-native-view-shot', () => () => null);
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => false }));
jest.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ profile: { id: mockUserId, username: mockUserId.toLowerCase() } }),
}));
jest.mock('../hooks/useWorkoutFeed', () => ({
  useWorkoutFeed: () => ({ feed: [], fetchFeed: mockRefresh }),
}));
jest.mock('../hooks/useCooperativeProgress', () => ({
  useCooperativeProgress: () => ({ players: null, refresh: mockRefresh }),
}));
jest.mock('../hooks/useChallengeMessages', () => ({
  useChallengeMessages: () => ({ messages: [], fetch: mockRefresh }),
}));
jest.mock('../lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: (field: string, value: unknown) => { mockFilters(field, value); return query; },
        in: () => query,
        is: (field: string, value: unknown) => { mockFilters(field, value); return query; },
        order: () => query,
        range: () => query,
        maybeSingle: async () => ({ data: mockMine }),
        single: mockDetail,
        then: (resolve: (value: object) => void) => Promise.resolve({
          data: table === 'challenge_participants'
            ? mockRows
            : table === 'workout_posts' ? mockWorkouts : [mockCompetitive,
              { ...mockCompetitive, id: 'mission', name: 'Daily Walk', is_global: true, renewal_type: 'daily', start_date: mockToday, end_date: mockToday },
              { ...mockCompetitive, id: 'weekly', name: 'Weekly Steps', is_global: true, renewal_type: 'weekly', start_date: mockTomorrow }],
          count: table === 'challenge_participants' ? mockRows.length : 3, error: null,
        }).then(resolve),
      };
      return query;
    },
    rpc: (name: string, args: object) => mockCount(name, args),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: () => mockRefresh(),
  },
}));

function renderScreen(component: React.ReactNode) {
  return render(<SafeAreaProvider initialMetrics={{
    frame: { x: 0, y: 0, width: 360, height: 800 },
    insets: { top: 0, left: 0, right: 0, bottom: 0 },
  }}>{component}</SafeAreaProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUserId = 'Alex';
  mockMine = { rank: 1, score: 30 };
  mockRows = mockRanked;
  mockJustJoined = false;
  mockWorkouts = [];
  mockDetail.mockResolvedValue({ data: mockCompetitive, error: null });
});

it('shows the name and a way back while the challenge is still loading', async () => {
  mockDetail.mockReturnValue(new Promise(() => {}));
  renderScreen(<ChallengeDetailScreen />);
  await act(async () => {});
  expect(screen.getByRole('header', { name: 'Weekend Movers' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
  expect(screen.getByLabelText('Loading challenge')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Share invite code' })).toBeNull();
}, 20000);

it('recovers from a rejected detail read without making the user leave the challenge', async () => {
  mockDetail.mockRejectedValueOnce(new Error('Offline'));
  renderScreen(<ChallengeDetailScreen />);
  fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('header', { name: 'Weekend Movers' })).toBeTruthy();
});

it('counts today’s workouts in a new challenge only after a yes, also those in another challenge, and offers a retry', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    // Personal, in a friend challenge, and one that already counts here through its copy.
    mockWorkouts = [
      { id: 'w1', activity_type: 'walk', challenge_id: null, parent_workout_id: null },
      { id: 'w2', activity_type: 'run', challenge_id: 'friends', parent_workout_id: null },
      { id: 'w3', activity_type: 'swim', challenge_id: 'friends', parent_workout_id: null },
      { id: 'copy', activity_type: 'swim', challenge_id: 'race', parent_workout_id: 'w3' },
    ];
    const opened = renderScreen(<ChallengeDetailScreen />);
    await act(async () => {});
    expect(alert).not.toHaveBeenCalled();
    opened.unmount();

    mockJustJoined = true;
    mockCount.mockResolvedValueOnce({ data: 1, error: null }).mockResolvedValue({ data: 2, error: null });
    renderScreen(<ChallengeDetailScreen />);
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0][0]).toBe('Count today’s 2 workouts?');
    expect(alert.mock.calls[0][1]).toMatch(/Walk, Run\. .*“Weekend Movers”, everyone in the challenge can see them/);
    for (const filter of [['user_id', 'Alex'], ['source', 'manual']]) {
      expect(mockFilters).toHaveBeenCalledWith(...filter);
    }
    expect(alert.mock.calls[0][2]?.map(action => action.text)).toEqual(['Not now', 'Count them']);
    expect(mockCount).not.toHaveBeenCalled();

    // Counting only some of them is a failure, not a success.
    await act(async () => { await alert.mock.calls[0][2]?.[1].onPress?.(); });
    expect(alert.mock.calls[1][0]).toBe('Could not count today’s activity');
    await act(async () => { await alert.mock.calls[1][2]?.[1].onPress?.(); });
    const call = ['count_workouts_in_challenge', { p_workout_ids: ['w1', 'w2'], p_challenge_id: 'race' }];
    expect(mockCount.mock.calls).toEqual([call, call]);
    expect(alert).toHaveBeenCalledTimes(2);
  } finally { alert.mockRestore(); }
}, 20000);

it('does not ask again about a workout that already counts here', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    mockJustJoined = true;
    mockWorkouts = [
      { id: 'w1', activity_type: 'walk', challenge_id: 'race', parent_workout_id: null },
      { id: 'w2', activity_type: 'run', challenge_id: 'friends', parent_workout_id: null },
      { id: 'copy', activity_type: 'run', challenge_id: 'race', parent_workout_id: 'w2' },
    ];
    renderScreen(<ChallengeDetailScreen />);
    await act(async () => {});
    expect(alert).not.toHaveBeenCalled();
  } finally { alert.mockRestore(); }
}, 20000);

it('does not offer to count a workout before the challenge starts', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    mockJustJoined = true;
    mockWorkouts = [{ id: 'w1', activity_type: 'walk' }];
    mockDetail.mockResolvedValue({ data: { ...mockCompetitive, status: 'upcoming', start_date: '2098-01-01' }, error: null });
    renderScreen(<ChallengeDetailScreen />);
    await act(async () => {});
    expect(alert).not.toHaveBeenCalled();
  } finally { alert.mockRestore(); }
}, 20000);

it('keeps Discover usable after a rejected join', async () => {
  const join = jest.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({ error: null });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    renderScreen(<DiscoverChallengesScreen myChallenges={[]} joinPublic={join} />);
    fireEvent.press(await screen.findByRole('button', { name: 'Join Weekend Movers' }));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not confirm membership', expect.any(String)));
    fireEvent.press(screen.getByRole('button', { name: 'Join Weekend Movers' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ChallengeDetail', { challengeId: 'race', challengeName: 'Weekend Movers', justJoined: true }));
  } finally { alert.mockRestore(); }
});

it('gives first place gold and the tallest podium tier, with silver and bronze below', async () => {
  renderScreen(<ChallengeDetailScreen />);
  await act(async () => {});
  expect(screen.getByLabelText('Position 1, Alex, 30 points')).toBeTruthy();
  for (const [rank, height, color] of [[1, 90, C.gold], [2, 70, C.silver], [3, 60, C.bronze]] as const) {
    const position = screen.getByLabelText(new RegExp(`^Position ${rank},`));
    const label = within(position).getByText(`#${rank}`);
    expect(StyleSheet.flatten(label.props.style).color).toBe(color);
    let bar = label.parent;
    while (bar && bar !== position && StyleSheet.flatten(bar.props.style)?.height == null) {
      bar = bar.parent;
    }
    expect(StyleSheet.flatten(bar?.props.style)?.height).toBe(height);
  }
}, 20000);

it('keeps all four challenge tabs on screen as an icon over one word', async () => {
  renderScreen(<ChallengeDetailScreen />);
  await act(async () => {});
  for (const name of ['Ranks', 'Feed', 'Banter', 'Info']) {
    const label = within(screen.getByRole('tab', { name })).getByText(new RegExp(`${name}$`));
    expect(label.props).toMatchObject({ numberOfLines: 2, adjustsFontSizeToFit: true });
    expect(label.props.children).toMatch(new RegExp(`\\n${name}$`));
  }
}, 20000);

it('shows the podium position as your rank before the database has ranked you', async () => {
  mockUserId = 'Sam';
  mockMine = { rank: null, score: 0 };
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
  try {
    renderScreen(<ChallengeDetailScreen />);
    await act(async () => {});
    expect(screen.getByText('YOUR RANK')).toBeTruthy();
    // Once on the podium, once on the rank card.
    expect(screen.getAllByText('#3')).toHaveLength(2);
    expect(screen.queryByText('#–')).toBeNull();
    expect(screen.queryByText('RACE42')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByText('📤 Share my rank')); });
    expect(share).toHaveBeenCalledWith({ message: expect.stringContaining("I'm #3 in \"Weekend Movers\"") });
  } finally { share.mockRestore(); }
});

it('shows the invite code on the leaderboard while you are the only participant', async () => {
  mockRows = mockRanked.slice(0, 1);
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
  try {
    renderScreen(<ChallengeDetailScreen />);
    await act(async () => {});
    expect(screen.getByText('WAITING FOR FRIENDS')).toBeTruthy();
    expect(screen.getByText('RACE42')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: '📤 Share invite code' })); });
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('RACE42') }));
  } finally { share.mockRestore(); }
});

it('loads public community and official challenges together and opens the joined challenge', async () => {
  const joinPublic = jest.fn().mockResolvedValue({ error: null });
  renderScreen(<DiscoverChallengesScreen header={<Text accessibilityRole="header">Challenges</Text>} myChallenges={[]} joinPublic={joinPublic} />);
  const action = await screen.findByRole('button', { name: 'Join Weekend Movers' });
  expect(within(screen.UNSAFE_getByType(ScrollView)).getByRole('header', { name: 'Challenges' })).toBeTruthy();
  expect(mockFilters).toHaveBeenCalledWith('is_public', true);
  expect(screen.getByRole('header', { name: 'Daily missions' })).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Weekly challenges' })).toBeTruthy();
  expect(screen.getByText(/Last day/)).toBeTruthy();
  expect(screen.getByText(/Starts tomorrow/)).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Community challenges' })).toBeTruthy();
  fireEvent.press(action);
  await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ChallengeDetail', { challengeId: 'race', challengeName: 'Weekend Movers', justJoined: true }));
  expect(joinPublic).toHaveBeenCalledWith('race');
});

it('shows only store-supplied Pro plans and no unsupported performance claim', async () => {
  const onPurchase = jest.fn().mockResolvedValue(true);
  const onClose = jest.fn();
  const monthly = { product: { priceString: '€4.49' } } as NonNullable<PremiumOffering['monthly']>;
  const props = { visible: true, onClose, onPurchase, onRestore: jest.fn() };
  const { rerender } = render(<UpgradeModal {...props} offering={{ monthly: null, yearly: null }} />);
  expect(screen.getByText('Pro plans are currently unavailable.')).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Free' })).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Pro' })).toBeTruthy();
  expect(screen.getByLabelText('Health Connect sync. Free: Included. Pro: Included.')).toBeTruthy();
  expect(screen.getByLabelText('Streak freeze credits. Free: None. Pro: 1 when you join, then 1 per month.')).toBeTruthy();
  expect(screen.queryByText(/win 3×/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Restore purchases' })).toBeTruthy();

  rerender(<UpgradeModal {...props} offering={{ monthly, yearly: null }} />);
  expect(screen.queryByText('Yearly')).toBeNull();
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Get Pro · €4.49 / month' })));
  expect(onClose).toHaveBeenCalled();
  expect(onPurchase).toHaveBeenCalledWith(monthly);
});

it('submits the selected yearly or monthly package using its own price', async () => {
  const onPurchase = jest.fn().mockResolvedValue(false);
  const monthly = { identifier: '$rc_monthly', product: { priceString: '$5.99' } } as NonNullable<PremiumOffering['monthly']>;
  const yearly = { identifier: '$rc_annual', product: { priceString: '$40.99' } } as NonNullable<PremiumOffering['yearly']>;
  render(<UpgradeModal visible onClose={jest.fn()} offering={{ monthly, yearly }}
    onPurchase={onPurchase} onRestore={async () => false} />);
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Get Pro · $40.99 / year' })));
  expect(onPurchase).toHaveBeenLastCalledWith(yearly);
  fireEvent.press(screen.getByRole('button', { name: /Monthly/ }));
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Get Pro · $5.99 / month' })));
  expect(onPurchase).toHaveBeenLastCalledWith(monthly);
});

it('shows complimentary Alpha Pro without exposing any charge or restore action', () => {
  const monthly = { product: { priceString: '$5.99' } } as NonNullable<PremiumOffering['monthly']>;
  const props = { visible: true, onClose: jest.fn(), onPurchase: jest.fn(), onRestore: jest.fn(),
    offering: { monthly, yearly: null }, billingAvailable: false };
  const { rerender } = render(<UpgradeModal {...props} isAlphaPro />);
  expect(screen.getByRole('header', { name: 'Pro is included during Alpha' })).toBeTruthy();
  expect(screen.getByText('1 for this Alpha')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Get Pro|Restore purchases/ })).toBeNull();
  expect(screen.queryByText('$5.99')).toBeNull();
  rerender(<UpgradeModal {...props} />);
  expect(screen.getByText('Use Continue with Google with the account registered for Alpha to access Pro.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Get Pro|Restore purchases/ })).toBeNull();
});

it('lets the user cancel checkout quietly and distinguishes a store failure from an empty restore', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const onClose = jest.fn();
  const monthly = { product: { priceString: '€4.49' } } as NonNullable<PremiumOffering['monthly']>;
  const restore = jest.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(false);
  try {
    render(<UpgradeModal visible onClose={onClose} offering={{ monthly, yearly: null }}
      onPurchase={async () => false} onRestore={restore} />);
    await act(async () => fireEvent.press(screen.getByText(/Get Pro/)));
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => fireEvent.press(screen.getByText('Restore purchases')));
    expect(alert.mock.calls[0][0]).toBe('Could not restore purchases');
    await act(async () => fireEvent.press(screen.getByText('Restore purchases')));
    expect(alert.mock.calls[1][0]).toBe('Nothing to restore');
  } finally {
    alert.mockRestore();
  }
});
