import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { LeaderboardEntry } from '../types/database';

export type LeaderboardCountry = { code: string; name: string };
type Board = { country: LeaderboardCountry; rows: LeaderboardEntry[]; myRank: number };
type Snapshot = { userId: string; board: Board | null; error: boolean };

export function useLocalLeaderboard(userId: string, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    if (!userId) return;
    const request = ++latest.current;
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc('get_local_leaderboard');
      if (error) throw error;
      if (request === latest.current) setSnapshot({ userId, board: data ?? null, error: false });
    } catch {
      if (request === latest.current) setSnapshot(previous => ({
        userId, board: previous?.userId === userId ? previous.board : null, error: true,
      }));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (enabled) void refresh();
    return () => { latest.current++; };
  }, [enabled, refresh]);

  async function chooseCountry(code: string | null) {
    const { error } = await supabase.rpc('set_leaderboard_country', { p_country_code: code });
    if (error) throw error;
    setSnapshot({ userId, board: null, error: false });
    await refresh();
  }

  const current = snapshot?.userId === userId ? snapshot : null;
  return { board: current?.board ?? null, error: current?.error ?? false, loading: enabled && (!current || loading), refresh, chooseCountry };
}
