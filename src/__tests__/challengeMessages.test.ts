import { act, renderHook } from '@testing-library/react-native';
import { useChallengeMessages } from '../hooks/useChallengeMessages';
import { useFitnessChallenges } from '../hooks/useFitnessChallenges';
import { supabase } from '../lib/supabase';

jest.mock('../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
jest.mock('react-native/Libraries/AppState/AppState', () => ({
  __esModule: true, default: { currentState: 'active', addEventListener: () => ({ remove: jest.fn() }) },
}));

const from = supabase.from as jest.Mock;
afterEach(() => jest.useRealTimers());

it('shows failed reads and sends, receives partner messages while visible, and stops refresh when closed', async () => {
  jest.useFakeTimers();
  const partner = { id: 'm1', sender_id: 'friend', message_key: 'warming_up' };
  const read = jest.fn().mockResolvedValueOnce({ error: { message: 'Offline' } }).mockResolvedValue({ data: [partner] });
  const insert = jest.fn().mockRejectedValueOnce(new Error('No response')).mockResolvedValue({ error: null });
  const query = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), in: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(), limit: read, insert };
  from.mockReturnValue(query);
  const view = renderHook(({ visible }: { visible: boolean }) => useChallengeMessages('pair', 'me', visible), { initialProps: { visible: true } });
  await act(async () => {});
  expect(view.result.current.failed).toBe(true);
  expect(query.in).toHaveBeenCalledWith('message_key', expect.arrayContaining(['warming_up', 'may_best_win']));
  await act(async () => { jest.advanceTimersByTime(30_000); });
  expect(view.result.current.messages).toEqual([partner]);
  expect(view.result.current.failed).toBe(false);
  await act(async () => { expect(await view.result.current.sendMessage('warming_up')).toMatch(/unconfirmed/); });
  expect(view.result.current.sending).toBe(false);
  await act(async () => { expect(await view.result.current.sendMessage('warming_up')).toBeNull(); });
  view.rerender({ visible: false });
  read.mockClear();
  await act(async () => { jest.advanceTimersByTime(60_000); });
  expect(read).not.toHaveBeenCalled();
});

it.each([true, false])('checks actual membership after a full challenge rejects a join (already a member: %s)', async member => {
  const query = {
    select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), order: async () => ({ data: [] }),
    insert: async () => ({ error: { code: 'P0001' } }),
    maybeSingle: async () => ({ data: member ? { id: 'membership' } : null, error: null }),
  };
  from.mockReturnValue(query);
  const hook = renderHook(() => useFitnessChallenges('me'));
  await act(async () => {
    const result = await hook.result.current.joinPublic('pair');
    expect(result.error).toBe(member ? null : 'Challenge is full');
  });
  expect(query.eq).toHaveBeenCalledWith('challenge_id', 'pair');
  expect(query.eq).toHaveBeenCalledWith('user_id', 'me');
});
