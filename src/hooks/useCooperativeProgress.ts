import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { countCooperativeWorkouts, fetchCooperativeProgress } from '../lib/cooperativeChallenge';
import type { CooperativeProgress } from '../lib/cooperativeChallenge';

export function useCooperativeProgress(challengeId?: string, userId?: string, today?: string) {
  const [snapshot, setSnapshot] = useState<{
    challengeId: string; players: CooperativeProgress[] | null; error: boolean;
    checkedInToday: boolean | null; date?: string; userId?: string;
  } | null>(null);
  const request = useRef(0);

  const refresh = useCallback(async () => {
    if (!challengeId) return;
    const latest = ++request.current;
    try {
      const [players, count] = await Promise.all([
        fetchCooperativeProgress(challengeId),
        userId && today ? countCooperativeWorkouts(challengeId, userId, today).catch(() => null) : null,
      ]);
      if (latest === request.current) setSnapshot({
        challengeId, players, error: false, checkedInToday: count === null ? null : count > 0, date: today, userId,
      });
    } catch {
      if (latest !== request.current) return;
      setSnapshot(previous => ({
        challengeId,
        players: previous?.challengeId === challengeId ? previous.players : null,
        error: true,
        checkedInToday: null,
        date: today,
        userId,
      }));
    }
  }, [challengeId, today, userId]);

  useFocusEffect(useCallback(() => {
    if (!challengeId) return;
    void refresh();
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') void refresh();
    }, 15_000);
    const state = AppState.addEventListener('change', next => { if (next === 'active') void refresh(); });
    return () => {
      request.current++;
      clearInterval(interval);
      state.remove();
    };
  }, [challengeId, refresh]));

  const current = snapshot?.challengeId === challengeId ? snapshot : null;
  const checkedInToday = current?.date === today && current?.userId === userId ? current?.checkedInToday ?? null : null;
  return { players: current?.players ?? null, error: current?.error ?? false, checkedInToday, refresh };
}
