import React from 'react';
import { Alert, FlatList, Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { addDays, format } from 'date-fns';
import { fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ChallengesScreen from '../screens/ChallengesScreen';
import CreateChallengeScreen from '../screens/CreateChallengeScreen';
import OnboardingScreen from '../screens/auth/OnboardingScreen';
import { C } from '../theme';

const mockNavigate = jest.fn();
const mockCreateChallenge = jest.fn();
const mockCreateCooperativeChallenge = jest.fn();
const mockJoinByCode = jest.fn();
const mockRpc = jest.fn();

jest.mock('../lib/supabase', () => ({
  supabase: { rpc: (...args: unknown[]) => mockRpc(...args) },
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
  useFocusEffect: jest.fn(),
}));

jest.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ profile: { id: 'user-1' } }),
}));

jest.mock('../hooks/useFitnessChallenges', () => ({
  useFitnessChallenges: () => ({
    myChallenges: [],
    createChallenge: mockCreateChallenge,
    createCooperativeChallenge: mockCreateCooperativeChallenge,
    joinByCode: mockJoinByCode,
  }),
}));

jest.mock('../hooks/usePremium', () => ({
  usePremium: () => ({ isPro: false, FREE_MAX_CHALLENGES: 3 }),
}));

jest.mock('@react-native-community/datetimepicker', () => () => null);
jest.mock('../screens/DiscoverChallengesScreen', () => () => null);
jest.mock('../components/UpgradeModal', () => () => null);

const initialMetrics = {
  frame: { x: 0, y: 0, width: 360, height: 800 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

function renderScreen(component: React.ReactElement) {
  return render(<SafeAreaProvider initialMetrics={initialMetrics}>{component}</SafeAreaProvider>);
}

beforeEach(() => jest.clearAllMocks());

it('lets a returning user sign in from the first onboarding screen', () => {
  renderScreen(<OnboardingScreen navigation={{ navigate: mockNavigate } as never} />);
  fireEvent.press(screen.getByRole('button', { name: 'Already have an account? Sign in' }));
  expect(mockNavigate).toHaveBeenCalledWith('Login');
});

it('offers account creation directly from the English welcome screen', () => {
  renderScreen(<OnboardingScreen navigation={{ navigate: mockNavigate } as never} />);
  expect(screen.getByRole('header', { name: 'Move together.' })).toBeTruthy();
  fireEvent.press(screen.getByText('Create account'));
  expect(mockNavigate).toHaveBeenCalledWith('Signup');
});

it('shrinks the welcome photo before the title, and scrolls only when even a small photo leaves no room', () => {
  renderScreen(<OnboardingScreen navigation={{ navigate: mockNavigate } as never} />);
  expect(screen.UNSAFE_queryByType(ScrollView)).toBeNull();
  const photo = screen.UNSAFE_getByType(Image);
  expect(StyleSheet.flatten(photo.props.style)).toMatchObject({ flexShrink: 1, minHeight: 0 });
  fireEvent(photo, 'layout', { nativeEvent: { layout: { height: 100 } } });
  expect(screen.UNSAFE_queryByType(ScrollView)).toBeNull();

  fireEvent(photo, 'layout', { nativeEvent: { layout: { height: 0 } } });
  const scroll = within(screen.UNSAFE_getByType(ScrollView));
  expect(scroll.getByRole('header', { name: 'Move together.' })).toBeTruthy();
  expect(scroll.getByText('Create account')).toBeTruthy();
  expect(screen.getAllByText('Sign in')).toHaveLength(1);
  expect(screen.UNSAFE_queryByType(Image)).toBeNull();
});

it('sets a Quick 1v1 to two players and seven calendar days', async () => {
  const today = new Date();
  mockCreateChallenge.mockResolvedValue({ error: null, challenge: { invite_code: 'TEST1234' } });

  renderScreen(<ChallengesScreen />);
  fireEvent.press(screen.getByText('Challenge a friend'));
  fireEvent.press(screen.getByRole('button', { name: '1v1' }));
  fireEvent.press(screen.getByText(/Create & get invite code/));

  await waitFor(() => expect(mockCreateChallenge).toHaveBeenCalledWith(expect.objectContaining({
    start_date: format(today, 'yyyy-MM-dd'),
    end_date: format(addDays(today, 6), 'yyyy-MM-dd'),
    scoring_modes: ['workouts'],
    points_per_workout: 1,
    is_public: false,
    max_participants: 2,
  })));
  expect(await screen.findByText('TEST1234')).toBeTruthy();
});

it.each([
  ['Challenge a friend', 'Challenge name'],
  ['Join with code', 'AB12CD34'],
])('moves the %s sheet to the top while its field is focused on Android', (button, placeholder) => {
  const os = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    renderScreen(<ChallengesScreen />);
    fireEvent.press(screen.getByText(button));
    const overlay = () => StyleSheet.flatten(screen.UNSAFE_getByType(KeyboardAvoidingView).parent!.props.style);
    expect(overlay().justifyContent).toBe('flex-end');
    fireEvent(screen.getByPlaceholderText(placeholder), 'focus');
    expect(overlay().justifyContent).toBe('flex-start');
    fireEvent(screen.getByPlaceholderText(placeholder), 'blur');
    expect(overlay().justifyContent).toBe('flex-end');
  } finally { os.restore(); }
});

it('scrolls the header away with the challenge list so a small screen shows more than one challenge', () => {
  renderScreen(<ChallengesScreen />);
  const list = within(screen.UNSAFE_getByType(FlatList));
  expect(list.getByRole('header', { name: 'Challenges' })).toBeTruthy();
  expect(list.getByText('Challenge a friend')).toBeTruthy();
  expect(list.getByRole('tab', { name: 'Active' })).toBeTruthy();
});

it('offers one main action on an empty Challenges screen', () => {
  renderScreen(<ChallengesScreen />);
  expect(screen.getByText('Challenge a friend above, or join a public challenge under Discover.')).toBeTruthy();
  const filled = screen.getAllByRole('button').filter(button => StyleSheet.flatten(button.props.style)?.backgroundColor === C.primary);
  expect(filled).toHaveLength(1);
  expect(within(filled[0]).getByText('Challenge a friend')).toBeTruthy();
});

it('asks for dates only on a custom duration, and for a description only on request', () => {
  renderScreen(<CreateChallengeScreen />);
  const summary = (days: number) => `${format(new Date(), 'MMM d')} – ${format(addDays(new Date(), days - 1), 'MMM d, yyyy')}`;
  expect(screen.getByText(summary(30))).toBeTruthy();
  expect(screen.queryByText('START DATE')).toBeNull();
  fireEvent.press(screen.getByText('1 Week'));
  expect(screen.getByText(summary(7))).toBeTruthy();
  fireEvent.press(screen.getByText('Custom'));
  expect(screen.queryByText(summary(7))).toBeNull();
  expect(screen.getByText('START DATE')).toBeTruthy();
  expect(screen.getByText('END DATE')).toBeTruthy();
  expect(screen.queryByPlaceholderText('Describe the challenge...')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: '+ Add a description' }));
  expect(screen.getByPlaceholderText('Describe the challenge...')).toBeTruthy();
});

it('opens the joined challenge after a valid invite code', async () => {
  mockJoinByCode.mockResolvedValue({ error: null, challenge: { id: 'challenge-1' } });

  renderScreen(<ChallengesScreen />);
  fireEvent.press(screen.getByText('Join with code'));
  fireEvent.changeText(screen.getByPlaceholderText('AB12CD34'), 'test1234');
  fireEvent.press(screen.getByText('Join challenge'));

  await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ChallengeDetail', { challengeId: 'challenge-1', justJoined: true }));
  expect(mockJoinByCode).toHaveBeenCalledWith('TEST1234');
});

it('distinguishes an offline invite check from an unknown code', async () => {
  const { useFitnessChallenges } = jest.requireActual<typeof import('../hooks/useFitnessChallenges')>('../hooks/useFitnessChallenges');
  const { result } = renderHook(() => useFitnessChallenges('user-1'));
  mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'TypeError: Network request failed' } });
  expect((await result.current.joinByCode('TEST1234')).error).toMatch(/check your connection/i);
  mockRpc.mockResolvedValueOnce({ data: null, error: null });
  expect((await result.current.joinByCode('TEST1234')).error).toBe('Invalid or unavailable invite code');
});

it('retains the invite code and lets the user retry after a lost connection', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    mockJoinByCode.mockRejectedValueOnce(new Error('Network request failed'))
      .mockResolvedValueOnce({ error: null, challenge: { id: 'challenge-1' } });
    renderScreen(<ChallengesScreen />);
    fireEvent.press(screen.getByText('Join with code'));
    fireEvent.changeText(screen.getByPlaceholderText('AB12CD34'), 'test1234');
    fireEvent.press(screen.getByText('Join challenge'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not join challenge', expect.stringMatching(/connection/)));
    fireEvent.press(screen.getByText('Join challenge'));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ChallengeDetail', { challengeId: 'challenge-1', justJoined: true }));
    expect(mockJoinByCode.mock.calls).toEqual([['TEST1234'], ['TEST1234']]);
  } finally {
    alert.mockRestore();
  }
});

it('creates an advanced challenge with zero backlog and presents only supported scoring', async () => {
  mockCreateChallenge.mockResolvedValue({ error: null, challenge: { id: 'challenge-1' } });
  renderScreen(<CreateChallengeScreen />);
  fireEvent.changeText(screen.getByPlaceholderText('e.g. January Fitness Month'), 'Team Week');
  fireEvent.press(screen.getByText('Next →'));

  expect(screen.queryByText(/Calories|Custom points/)).toBeNull();
  fireEvent.changeText(screen.getByLabelText('Points per workout'), '0');
  fireEvent.press(screen.getByText(/Distance \(km\)/));
  fireEvent.changeText(screen.getByLabelText('Points per km'), '1,5');
  fireEvent.press(screen.getByText('Next →'));
  fireEvent.changeText(screen.getByPlaceholderText('7'), '0');
  fireEvent.press(screen.getByText('Next →'));
  fireEvent.press(screen.getByText(/Create challenge/));

  await waitFor(() => expect(mockCreateChallenge).toHaveBeenCalledWith(expect.objectContaining({
    name: 'Team Week',
    points_per_workout: 0,
    points_per_km: 1.5,
    backlog_days_allowed: 0,
    max_participants: 20,
  })));
});

it.each(['Challenge a friend', 'Join with code'])('keeps the last button of the "%s" sheet above the navigation buttons', opener => {
  render(<SafeAreaProvider initialMetrics={{ ...initialMetrics, insets: { ...initialMetrics.insets, bottom: 48 } }}><ChallengesScreen /></SafeAreaProvider>);
  fireEvent.press(screen.getByText(opener));
  let sheet = screen.getByText('Cancel').parent;
  while (sheet && !StyleSheet.flatten(sheet.props.style)?.paddingBottom) sheet = sheet.parent;
  expect(StyleSheet.flatten(sheet?.props.style).paddingBottom).toBe(48);
});

it('defaults to a seven-day shared goal and opens the created challenge', async () => {
  const today = new Date();
  mockCreateCooperativeChallenge.mockResolvedValue({
    error: null, challenge: { id: 'cooperative-1', name: '7-Day Team Goal', invite_code: 'A123456789BC' },
  });
  renderScreen(<ChallengesScreen />);
  fireEvent.press(screen.getByText('Challenge a friend'));
  expect(screen.getByText(/each of you aims for three active days/i)).toBeTruthy();
  fireEvent.press(screen.getByText(/Create & get invite code/));

  await waitFor(() => expect(mockCreateCooperativeChallenge).toHaveBeenCalledWith(
    '7-Day Team Goal', format(today, 'yyyy-MM-dd'),
  ));
  expect(await screen.findByText('A123456789BC')).toBeTruthy();
  fireEvent.press(screen.getByText('View challenge'));
  expect(mockNavigate).toHaveBeenCalledWith('ChallengeDetail', { challengeId: 'cooperative-1', challengeName: '7-Day Team Goal', justJoined: true });
});
