import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import type { ChallengeParticipant, Profile } from '../types/database';

type MyStanding = Pick<ChallengeParticipant, 'score' | 'rank'>;
type Standing = Pick<ChallengeParticipant, 'id' | 'user_id' | 'score'> & {
  profile: Pick<Profile, 'username' | 'full_name' | 'avatar_url'> | null;
};
type Page = { challengeId: string; userId: string; number: number; total: number; rows: Standing[]; mine: MyStanding | null };
export const STANDINGS_PAGE_SIZE = 50;
const REFRESH_MS = 30_000;

export function useChallengeStandings(challengeId: string, userId: string, enabled: boolean) {
  const [requested, setRequested] = useState({ id: challengeId, page: 0 });
  const page = requested.id === challengeId ? requested.page : 0;
  const setPage = (number: number) => setRequested({ id: challengeId, page: number });
  const [snapshot, setSnapshot] = useState<Page | null>(null);
  const [error, setError] = useState(false);
  const currentRefresh = useRef<(() => Promise<void>) | null>(null);
  const refresh = useCallback(async () => { await currentRefresh.current?.(); }, []);

  useFocusEffect(useCallback(() => {
    if (!enabled || !userId) return;
    let active = true;
    let inFlight: Promise<void> | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const load = async () => {
      if (inFlight) return inFlight;
      const offset = page * STANDINGS_PAGE_SIZE;
      inFlight = (async () => {
        try {
          const [list, own] = await Promise.all([
            supabase.from('challenge_participants')
              .select('id,user_id,score,profile:profiles(username,full_name,avatar_url)', { count: 'exact' })
              .eq('challenge_id', challengeId).order('score', { ascending: false })
              .order('joined_at').order('id').range(offset, offset + STANDINGS_PAGE_SIZE - 1),
            supabase.from('challenge_participants').select('score,rank')
              .eq('challenge_id', challengeId).eq('user_id', userId).maybeSingle(),
          ]);
          if (!active) return;
          // PostgREST returns 416 when withdrawals remove the last page.
          if (page > 0 && list.status === 416) {
            setRequested({ id: challengeId, page: 0 });
            return;
          }
          if (list.error || own.error || list.count == null) throw new Error('Standings unavailable');
          if (page > 0 && offset >= list.count) {
            setRequested({ id: challengeId, page: Math.max(0, Math.ceil(list.count / STANDINGS_PAGE_SIZE) - 1) });
            return;
          }
          setSnapshot({ challengeId, userId, number: page, total: list.count,
            rows: (list.data ?? []) as unknown as Standing[], mine: own.data });
          setError(false);
        } catch {
          if (active) setError(true);
        } finally {
          inFlight = undefined;
        }
      })();
      return inFlight;
    };
    const onState = (state: string) => {
      clearInterval(timer);
      if (state === 'active') {
        void load();
        timer = setInterval(load, REFRESH_MS);
      }
    };
    currentRefresh.current = load;
    onState(AppState.currentState ?? 'active');
    const listener = AppState.addEventListener('change', onState);
    return () => {
      active = false;
      clearInterval(timer);
      listener.remove();
      currentRefresh.current = null;
    };
  }, [challengeId, enabled, page, userId]));

  const visible = snapshot?.challengeId === challengeId && snapshot.userId === userId ? snapshot : null;
  return { snapshot: visible, page, setPage, error, refresh };
}
