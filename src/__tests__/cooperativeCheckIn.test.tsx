import React from 'react';
import { Alert, Keyboard, Platform } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import LogWorkoutScreen from '../screens/LogWorkoutScreen';
import { CooperativeGoalCard } from '../components/CooperativeGoalCard';
import { scheduleStreakReminder } from '../lib/streakNotification';
import { toLocalDate } from '../lib/dateUtils';
import type { FitnessChallenge } from '../types/database';

const mockLogWorkout = jest.fn();
const mockUpdateWorkout = jest.fn();
const teamParams = { challengeId: 'friend-1', challengeName: 'Morning Movers', cooperativeGoal: 3 };
let mockParams: object = teamParams;
const mockGoBack = jest.fn();
const mockPopTo = jest.fn();
const mockRefreshProfile = jest.fn();
let mockDayCount = 1;
let mockStreak: { current_streak: number; last_active_date: string } | null = null;
const mockRefreshStreak = jest.fn();
let mockChallenges: FitnessChallenge[] = [];

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: mockGoBack, popTo: mockPopTo }),
  useRoute: () => ({ params: mockParams }),
}));
jest.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ profile: { id: 'user-1' }, refreshProfile: mockRefreshProfile }),
}));
jest.mock('../hooks/useWorkoutFeed', () => ({
  useWorkoutFeed: () => ({ logWorkout: mockLogWorkout, updateWorkout: mockUpdateWorkout }),
}));
jest.mock('../hooks/useFitnessChallenges', () => ({
  useFitnessChallenges: () => ({ myChallenges: mockChallenges }),
}));
jest.mock('../hooks/useStreaks', () => ({
  useStreaks: () => ({ streak: mockStreak, refreshStreak: mockRefreshStreak }),
}));
jest.mock('../lib/streakNotification', () => ({
  scheduleStreakReminder: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@react-native-community/datetimepicker', () => () => null);
jest.mock('expo-haptics', () => ({}));
jest.mock('../lib/supabase', () => {
  const query = {
    select: () => query,
    eq: () => query,
    neq: () => query,
    or: async () => ({ count: mockDayCount, error: null }),
  };
  return {
    supabase: {
      from: () => query,
      rpc: async () => ({ data: [{ user_id: 'user-1', name: 'Jordan', active_days: 2 }], error: null }),
    },
  };
});

function logWorkoutScreen() {
  return (
    <SafeAreaProvider initialMetrics={{
      frame: { x: 0, y: 0, width: 360, height: 800 },
      insets: { top: 0, left: 0, right: 0, bottom: 0 },
    }}>
      <LogWorkoutScreen />
    </SafeAreaProvider>
  );
}
const renderLogWorkout = () => render(logWorkoutScreen());

beforeEach(() => {
  jest.clearAllMocks();
  mockDayCount = 1;
  mockStreak = null;
  mockRefreshStreak.mockResolvedValue(undefined);
  mockChallenges = [];
  mockLogWorkout.mockResolvedValue({ error: null });
  mockUpdateWorkout.mockResolvedValue({ error: null });
  mockParams = teamParams;
});

it('saves a short workout and opens the selected team from the receipt', async () => {
  renderLogWorkout();
  expect(screen.getByText('Shared with this challenge. Each date counts once.')).toBeTruthy();
  expect(screen.getByLabelText('Duration in minutes')).toBeTruthy();
  expect(screen.getByLabelText('Steps')).toBeTruthy();
  expect(screen.queryByPlaceholderText('5.0')).toBeNull();
  fireEvent.press(screen.getByText('Walk'));
  fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '5');
  fireEvent.press(screen.getByText('Save workout'));
  await waitFor(() => expect(mockLogWorkout).toHaveBeenCalledWith(expect.objectContaining({
    activity_type: 'walk', cooperative: true, challenge_id: 'friend-1',
    duration_minutes: 5, imageUri: undefined,
  })));
  expect(await screen.findByText('2 of 3 active days toward your team goal.')).toBeTruthy();
  expect(screen.getByText('Today’s streak goal is still open.')).toBeTruthy();
  expect(scheduleStreakReminder).toHaveBeenCalledWith('user-1', 0, null, undefined);
  fireEvent.press(screen.getByRole('button', { name: 'View team progress' }));
  expect(mockPopTo).toHaveBeenCalledWith('ChallengeDetail', { challengeId: 'friend-1', challengeName: 'Morning Movers' });
});

it('asks for duration, steps or distance before a new workout can be saved', async () => {
  renderLogWorkout();
  expect(screen.getByText('Choose an activity to save.')).toBeTruthy();
  fireEvent.press(screen.getByText('Walk'));
  fireEvent.press(screen.getByText('Add details or a photo'));
  fireEvent.changeText(screen.getByPlaceholderText('300'), '120');
  expect(screen.getByText('Add duration, steps or distance to save.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Save workout' })).toBeDisabled();
  fireEvent.press(screen.getByText('Save workout'));
  expect(mockLogWorkout).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByPlaceholderText('5.0'), '2');
  expect(screen.queryByText('Add duration, steps or distance to save.')).toBeNull();
  fireEvent.press(screen.getByText('Save workout'));
  await waitFor(() => expect(mockLogWorkout).toHaveBeenCalledWith(expect.objectContaining({ distance_km: 2, calories: 120 })));
});

it('hides the missing-numbers line while the Android keyboard is open, so it cannot cover the field', () => {
  const os = jest.replaceProperty(Platform, 'OS', 'android');
  const listeners: Record<string, (e: unknown) => void> = {};
  const addListener = jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, cb: (e: unknown) => void) => {
    listeners[event] = cb;
    return { remove: jest.fn() };
  }) as never);
  try {
    renderLogWorkout();
    fireEvent.press(screen.getByText('Walk'));
    act(() => listeners.keyboardDidShow({ endCoordinates: { height: 280 } }));
    expect(screen.queryByText('Add duration, steps or distance to save.')).toBeNull();
    act(() => listeners.keyboardDidHide({ endCoordinates: { height: 0 } }));
    expect(screen.getByText('Add duration, steps or distance to save.')).toBeTruthy();
  } finally {
    addListener.mockRestore();
    os.restore();
  }
});

it('does not let an edit empty a workout', async () => {
  mockParams = { editWorkout: { id: 'post-1', activity_type: 'run', duration_minutes: 30, workout_date: '2026-12-01' } };
  renderLogWorkout();
  fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '');
  expect(screen.getByText('Add duration, steps or distance to save.')).toBeTruthy();
  fireEvent.press(screen.getByText('Save changes'));
  expect(mockUpdateWorkout).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('Steps'), '4000');
  fireEvent.press(screen.getByText('Save changes'));
  await waitFor(() => expect(mockUpdateWorkout).toHaveBeenCalledWith('post-1', expect.objectContaining({ duration_minutes: null, steps: 4000 })));
  expect(await screen.findByText('Workout updated')).toBeTruthy();
});

it('shows the running time needed and confirms qualification before the workout is saved', async () => {
  renderLogWorkout();
  fireEvent.press(screen.getByText('Run'));
  fireEvent.changeText(screen.getByLabelText('Steps'), '7500');
  expect(screen.getByText(/Log at least 20 minutes to qualify/)).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '19,5');
  expect(screen.getByText('0.5 min to go')).toBeTruthy();
  expect(screen.queryByText('This workout qualifies for today’s streak.')).toBeNull();
  fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '20');
  expect(screen.getByText('This workout qualifies for today’s streak.')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Save workout' }));
  expect(await screen.findByText('This workout meets today’s streak goal.')).toBeTruthy();
  expect(mockLogWorkout).toHaveBeenCalledWith(expect.objectContaining({ activity_type: 'run', duration_minutes: 20, steps: 7500 }));
});

it('ends a saved workout with the points earned, and the streak only once the database confirms it', async () => {
  mockStreak = { current_streak: 4, last_active_date: '2020-01-01' };
  const { rerender } = renderLogWorkout();
  fireEvent.press(screen.getByText('Run'));
  fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '65');
  fireEvent.press(screen.getByRole('button', { name: 'Save workout' }));
  expect(await screen.findByText('+3 pts to your total')).toBeTruthy();
  expect(mockRefreshStreak).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/day streak/)).toBeNull();
  mockStreak = { current_streak: 5, last_active_date: toLocalDate(new Date()) };
  rerender(logWorkoutScreen());
  expect(screen.getByText('🔥 5-day streak')).toBeTruthy();
});

it('shows the last step needed for a walk without opening optional details', () => {
  renderLogWorkout();
  fireEvent.press(screen.getByText('Walk'));
  fireEvent.changeText(screen.getByLabelText('Steps'), '7499');
  expect(screen.getByText('1 step to go')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Steps'), '7500');
  expect(screen.getByText('This workout qualifies for today’s streak.')).toBeTruthy();
  expect(screen.queryByPlaceholderText('5.0')).toBeNull();
});

it.each(['0,8', '0.8'])('saves the full distance entered as %s', async distance => {
  renderLogWorkout();
  fireEvent.press(screen.getByText('Walk'));
  fireEvent.press(screen.getByText('Add details or a photo'));
  fireEvent.changeText(screen.getByPlaceholderText('5.0'), distance);
  fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '12,5');
  fireEvent.press(screen.getByText('Save workout'));
  await waitFor(() => expect(mockLogWorkout).toHaveBeenCalledWith(expect.objectContaining({
    distance_km: 0.8, duration_minutes: 12.5,
  })));
});

it('keeps a workout editable if a step count contains a fraction', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    renderLogWorkout();
    fireEvent.press(screen.getByText('Walk'));
    fireEvent.changeText(screen.getByLabelText('Steps'), '123.5');
    fireEvent.press(screen.getByText('Save workout'));
    expect(alert).toHaveBeenCalledWith('Invalid Input', 'Steps must be a positive whole number.');
    expect(mockLogWorkout).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('Steps'), '123');
    fireEvent.press(screen.getByText('Save workout'));
    await waitFor(() => expect(mockLogWorkout).toHaveBeenCalledWith(expect.objectContaining({ steps: 123 })));
  } finally {
    alert.mockRestore();
  }
});

it('offers confirmation after an interrupted save before showing a receipt', async () => {
  mockLogWorkout.mockResolvedValueOnce({ error: 'Unconfirmed save', unconfirmed: true });
  renderLogWorkout();
  fireEvent.press(screen.getByText('Walk'));
  fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '5');
  fireEvent.press(screen.getByText('Save workout'));
  expect(await screen.findByText('Retry save')).toBeTruthy();
  expect(screen.queryByText('Workout saved')).toBeNull();
  fireEvent.press(screen.getByText('Retry save'));
  expect(await screen.findByText('Workout saved')).toBeTruthy();
  expect(mockLogWorkout.mock.calls[0][0]).toEqual(mockLogWorkout.mock.calls[1][0]);
});

it('explains why a second workout on the same date does not add a team day', async () => {
  mockDayCount = 2;
  renderLogWorkout();
  fireEvent.press(screen.getByText('Walk'));
  fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '5');
  fireEvent.press(screen.getByText('Save workout'));
  expect(await screen.findByText('This date already counted. 2 of 3 active days toward your team goal.')).toBeTruthy();
  fireEvent.press(screen.getByText('Done'));
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});

it('lets people keep a workout personal even if they are in an active team challenge', async () => {
  mockChallenges = [{
    id: 'friend-1', name: 'Morning Movers', cooperative_goal_days: 3, status: 'active',
  } as FitnessChallenge];
  renderLogWorkout();
  fireEvent.press(screen.getByRole('button', { name: 'Personal workout' }));
  fireEvent.press(screen.getByText('Walk'));
  fireEvent.changeText(screen.getByLabelText('Duration in minutes'), '5');
  fireEvent.press(screen.getByText('Save workout'));
  await screen.findByText('Workout saved');
  expect(mockLogWorkout).toHaveBeenCalledWith(expect.objectContaining({ challenge_id: null }));
  expect(mockLogWorkout.mock.calls[0][0].cooperative).toBeUndefined();
  expect(screen.queryByText('View team progress')).toBeNull();
});

it('shows both friends and celebrates only when both have reached their goal', () => {
  const players = [
    { user_id: 'friend', name: 'Alex', active_days: 2 },
    { user_id: 'user-1', name: 'Jordan', active_days: 4 },
  ];
  const { rerender } = render(<CooperativeGoalCard goal={3} players={players} userId="user-1" onRetry={jest.fn()} />);
  expect(screen.getByText('You')).toBeTruthy();
  expect(screen.getByText('Alex')).toBeTruthy();
  expect(screen.getByText('3/3 days')).toBeTruthy();
  expect(screen.getByText('2/3 days')).toBeTruthy();
  expect(screen.queryByText('Goal reached together')).toBeNull();

  const complete = [{ ...players[0], active_days: 3 }, players[1]];
  rerender(<CooperativeGoalCard goal={3} players={complete} userId="user-1" onRetry={jest.fn()} />);
  expect(screen.getByText('Goal reached together')).toBeTruthy();
});
