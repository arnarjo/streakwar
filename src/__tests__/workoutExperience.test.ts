import { act, renderHook } from '@testing-library/react-native';
import { uuid } from 'expo-modules-core';
import { useWorkoutFeed } from '../hooks/useWorkoutFeed';
import { supabase } from '../lib/supabase';
import { fetchSyncedDay } from '../lib/workoutFeed';
import { WORKOUT_SESSION_FILTER } from '../lib/utils';

jest.mock('../lib/supabase', () => ({
  supabase: {
    from: jest.fn(),
    channel: jest.fn(),
    removeChannel: jest.fn(),
    storage: { from: jest.fn() },
  },
}));

jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-file-system', () => ({
  File: class {
    async arrayBuffer() { return new ArrayBuffer(8); }
  },
}));

const from = supabase.from as jest.Mock;
const channel = supabase.channel as jest.Mock;
const fromStorage = supabase.storage.from as jest.Mock;
const challengeId = 'challenge-1';

const postQuery = () => {
  const response = jest.fn().mockResolvedValue({ data: [], error: null });
  return {
    response, then: (resolve: (result: unknown) => void) => response().then(resolve),
    select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    neq: jest.fn().mockReturnThis(), is: jest.fn().mockReturnThis(),
    or: jest.fn().mockReturnThis(), lte: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(),
  };
};

beforeEach(() => {
  jest.resetAllMocks();
  let sequence = 0;
  jest.spyOn(uuid, 'v4').mockImplementation(() => '00000000-0000-4000-8000-' + String(++sequence).padStart(12, '0'));
});
afterEach(() => jest.restoreAllMocks());
afterEach(() => jest.useRealTimers());

it('refreshes only the current challenge after a realtime workout event', async () => {
  jest.useFakeTimers();
  const query = postQuery();
  const on = jest.fn().mockReturnThis();
  channel.mockReturnValue({ on, subscribe: jest.fn().mockReturnThis() });
  from.mockReturnValue(query);

  const { result } = renderHook(() => useWorkoutFeed('user-1', { challengeId }));
  expect(on).toHaveBeenCalledWith(
    'postgres_changes',
    expect.objectContaining({ filter: 'source=eq.manual' }),
    expect.any(Function),
  );

  await act(async () => { await result.current.fetchFeed(); });
  await act(async () => {
    const onWorkout = on.mock.calls[0][2];
    onWorkout({ new: { source: 'manual', challenge_id: 'other' } });
    jest.advanceTimersByTime(1500);
    expect(from).toHaveBeenCalledTimes(1);
    onWorkout({ new: { source: 'manual', challenge_id: challengeId } });
    jest.advanceTimersByTime(1500);
  });

  expect(query.eq.mock.calls).toEqual([
    ['source', 'manual'], ['challenge_id', challengeId], ['source', 'manual'], ['challenge_id', challengeId],
  ]);
  expect(from.mock.calls).toEqual([['workout_posts'], ['workout_posts']]);
});

it('reports a returned database error and clears it after retry', async () => {
  const query = postQuery();
  query.response.mockResolvedValueOnce({ data: null, error: { message: 'Service unavailable' } });
  from.mockReturnValue(query);
  const { result } = renderHook(() => useWorkoutFeed('user-1', { challengeId, live: false }));

  await act(async () => { await result.current.fetchFeed(); });
  expect(result.current.feedError).toMatch(/could not load feed/i);
  expect(result.current.loading).toBe(false);

  await act(async () => { await result.current.fetchFeed(); });
  expect(result.current.feedError).toBeNull();
  expect(result.current.feed).toEqual([]);
});

it('keeps personal workouts in the Home feed after a user joins a challenge', async () => {
  const participating = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockResolvedValue({
    data: [{ challenge_id: challengeId }], error: null,
  }) };
  const or = jest.fn().mockResolvedValue({ data: [], error: null });
  const workoutPosts = { ...postQuery(), or };
  from.mockImplementation(table => table === 'challenge_participants' ? participating : workoutPosts);
  const { result } = renderHook(() => useWorkoutFeed('user-1', { live: false }));
  await act(async () => { await result.current.fetchFeed(); });
  expect(or).toHaveBeenCalledWith('user_id.eq.user-1,challenge_id.in.(challenge-1)');
  // A workout that counts in two challenges appears once.
  expect(workoutPosts.is).toHaveBeenCalledWith('parent_workout_id', null);
  expect(workoutPosts.eq).toHaveBeenCalledWith('source', 'manual');
});

it('keeps imports from 1,000 other members from refreshing Home or the group feed', async () => {
  jest.useFakeTimers();
  const on = jest.fn().mockReturnThis();
  channel.mockReturnValue({ on, subscribe: jest.fn().mockReturnThis() });
  renderHook(() => useWorkoutFeed('me'));
  renderHook(() => useWorkoutFeed('me', { challengeId }));
  expect(on.mock.calls.map(call => call[1].filter)).toEqual(['source=eq.manual', 'source=eq.manual']);
  await act(async () => {
    for (let i = 0; i < 1000; i++) {
      for (const call of on.mock.calls) call[2]({ new: { user_id: `peer-${i}`, source: 'health_connect', challenge_id: challengeId } });
    }
    jest.advanceTimersByTime(1500);
  });
  expect(from).not.toHaveBeenCalled();
});

it('reads a complete personal workout day across page boundaries and preserves the previous day cursor', async () => {
  const day = '2026-11-20';
  const previous = '2026-11-17';
  const makePost = (id: string, date = day) => ({ id, source: 'health_connect', external_activity_id: id, workout_date: date });
  const first = Array.from({ length: 50 }, (_, i) => makePost(String(100 - i)));
  const q = postQuery();
  q.response.mockResolvedValueOnce({ data: first }).mockResolvedValueOnce({ data: [
    { ...makePost('copy'), external_activity_id: '100' }, makePost('50'), makePost('49', previous),
  ] });
  from.mockReturnValue(q);
  const result = await fetchSyncedDay('me', day);
  expect(result.posts).toHaveLength(51);
  expect(result.earlierDay).toBe(previous);
  expect(q.eq).toHaveBeenCalledWith('user_id', 'me');
  expect(q.neq).toHaveBeenCalledWith('source', 'manual');
  expect(q.is).toHaveBeenCalledWith('parent_workout_id', null);
  expect(q.or).toHaveBeenCalledWith(WORKOUT_SESSION_FILTER);
  expect(q.lte).toHaveBeenCalledWith('workout_date', day);
  expect(q.or).toHaveBeenCalledWith(`workout_date.lt.${day},and(workout_date.eq.${day},id.lt.51)`);
});

const workout = {
  activity_type: 'walk',
  duration_minutes: 20,
  distance_km: null,
  calories: null,
  steps: null,
  caption: '',
  challenge_id: challengeId,
  workout_date: '2026-11-20',
  source: 'manual',
  imageUri: 'file:///test/workout.png',
} as const;

it('keeps the workout unsaved if the selected attachment fails to upload', async () => {
  const upload = jest.fn().mockResolvedValue({ error: { message: 'Upload denied' } });
  fromStorage.mockReturnValue({ upload });
  const { result } = renderHook(() => useWorkoutFeed('user-1', { live: false }));

  await expect(result.current.logWorkout(workout)).resolves.toEqual({
    error: expect.stringMatching(/could not upload/i),
  });
  expect(from).not.toHaveBeenCalled();
  expect(channel).not.toHaveBeenCalled();
});

it('uses the photo MIME type and saves a private reference only after upload succeeds', async () => {
  const upload = jest.fn().mockResolvedValue({ error: null });
  const getPublicUrl = jest.fn();
  fromStorage.mockReturnValue({ upload, getPublicUrl });
  const insert = jest.fn().mockResolvedValue({ error: null });
  from.mockReturnValue({ insert });
  const { result } = renderHook(() => useWorkoutFeed('user-1', { live: false }));

  await expect(result.current.logWorkout(workout)).resolves.toMatchObject({ error: null });
  expect(upload).toHaveBeenCalledWith(
    expect.stringMatching(/^user-1\/[0-9a-f-]{36}\.png$/),
    expect.any(ArrayBuffer),
    { contentType: 'image/png' },
  );
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({
    challenge_id: challengeId,
    media_type: 'photo',
    media_url: expect.stringMatching(/^workout-media\/user-1\/[0-9a-f-]{36}\.png$/),
  }));
  expect(getPublicUrl).not.toHaveBeenCalled();
});

it.each([true, false])('resolves an interrupted save once, with one upload (first insert committed: %s)', async committed => {
  const rows = new Set<string>();
  let firstAttempt = true;
  const insert = jest.fn(async (row: { id: string }) => {
    if (firstAttempt) {
      firstAttempt = false;
      if (committed) rows.add(row.id);
      throw new Error('Response lost');
    }
    rows.add(row.id);
    return { error: null };
  });
  const query = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    maybeSingle: async () => ({ data: rows.size ? { id: [...rows][0] } : null, error: null }), insert };
  from.mockReturnValue(query);
  const upload = jest.fn().mockResolvedValue({ error: null });
  fromStorage.mockReturnValue({ upload });
  const { result } = renderHook(() => useWorkoutFeed('user-1', { live: false }));
  expect((await result.current.logWorkout(workout)).unconfirmed).toBe(true);
  await expect(result.current.logWorkout(workout)).resolves.toMatchObject({ error: null });
  expect(query.eq).toHaveBeenCalledWith('id', insert.mock.calls[0][0].id);
  expect(rows).toContain(insert.mock.calls[0][0].id);
  expect(rows.size).toBe(1);
  expect(upload).toHaveBeenCalledTimes(1);
  await expect(result.current.logWorkout(workout)).resolves.toMatchObject({ error: null });
  expect(rows.size).toBe(2);
});

it('reports when an edited workout was removed before the user saved changes', async () => {
  from.mockReturnValue({ update: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(), maybeSingle: async () => ({ data: null, error: null }) });
  const { result } = renderHook(() => useWorkoutFeed('user-1', { live: false }));
  expect((await result.current.updateWorkout('removed', workout)).error).toMatch(/no longer available/);
});

it('distinguishes successful workout deletion from a failed photo cleanup', async () => {
  from.mockReturnValue({ delete: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(), maybeSingle: async () => ({ data: { media_url: 'workout-media/user-1/photo.jpg' }, error: null }) });
  const remove = jest.fn().mockRejectedValue(new Error('Offline'));
  fromStorage.mockReturnValue({ remove });
  const { result } = renderHook(() => useWorkoutFeed('user-1', { live: false }));
  await act(async () => {
    expect((await result.current.deleteWorkout('workout-1')).error).toMatch(/workout was deleted.*stored photo/i);
  });
  expect(remove).toHaveBeenCalledWith(['user-1/photo.jpg']);
});

it('signs a stored legacy media URL using its bucket and path', async () => {
  const storedPath = 'user-1/old.png';
  const query = postQuery();
  query.response.mockResolvedValue({ data: [{
    id: 'post-1', media_url: 'https://example.invalid/storage/v1/object/public/workout-media/' + storedPath,
  }], error: null });
  const interactionQuery = { select: jest.fn().mockReturnThis(), in: jest.fn().mockReturnThis(),
    then: (resolve: (value: unknown) => void) => Promise.resolve({ data: [] }).then(resolve) };
  from.mockImplementation(table => table === 'workout_posts' ? query : interactionQuery);
  const createSignedUrls = jest.fn().mockResolvedValue({ data: [{ path: storedPath, signedUrl: 'https://example.invalid/signed' }] });
  fromStorage.mockReturnValue({ createSignedUrls });
  const { result } = renderHook(() => useWorkoutFeed('user-1', { challengeId, live: false }));
  await act(async () => { await result.current.fetchFeed(); });
  expect(createSignedUrls).toHaveBeenCalledWith([storedPath], 600);
  expect(fromStorage).toHaveBeenCalledWith('workout-media');
  expect(result.current.feed[0].media_url).toBe('https://example.invalid/signed');
});

it('uploads a cooperative photo as private binary data and saves a storage reference', async () => {
  const upload = jest.fn().mockResolvedValue({ error: null });
  const getPublicUrl = jest.fn();
  fromStorage.mockReturnValue({ upload, getPublicUrl });
  const insert = jest.fn().mockResolvedValue({ error: null });
  from.mockReturnValue({ insert });
  const { result } = renderHook(() => useWorkoutFeed('user-1', { live: false }));

  await expect(result.current.logWorkout({ ...workout, cooperative: true })).resolves.toMatchObject({ error: null });
  expect(fromStorage).toHaveBeenCalledWith('friend-challenge-media');
  expect(upload).toHaveBeenCalledWith(
    expect.stringMatching(/^challenge-1\/user-1\/[0-9a-f-]{36}\.png$/),
    expect.any(ArrayBuffer),
    { contentType: 'image/png' },
  );
  expect(getPublicUrl).not.toHaveBeenCalled();
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({
    media_url: expect.stringMatching(/^friend-challenge-media\/challenge-1\/user-1\//),
  }));
});
