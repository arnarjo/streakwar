import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { leagueWeek } from '../lib/dateUtils';
import type { LeagueTier, LeagueMember } from '../types/database';

export function useLeague(userId: string) {
  const [members, setMembers]   = useState<LeagueMember[]>([]);
  const [myTier, setMyTier]     = useState<LeagueTier>('bronze');
  const [myRank, setMyRank]     = useState<number | null>(null);
  const [loading, setLoading]   = useState(false);

  const fetch = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    const weekStart = leagueWeek().start;

    try {
      const { data: tierRow, error: tierError } = await supabase
        .from('user_league_tier')
        .select('tier')
        .eq('user_id', userId)
        .maybeSingle();

      if (tierError) return;
      if (tierRow) {
        setMyTier(tierRow.tier as LeagueTier);
      } else {
        await supabase
          .from('user_league_tier')
          .upsert(
            { user_id: userId, tier: 'bronze' },
            { onConflict: 'user_id', ignoreDuplicates: true }
          );
        setMyTier('bronze');
      }

      const { data: membership, error: membershipError } = await supabase
        .from('league_memberships')
        .select('group_id')
        .eq('user_id', userId)
        .eq('week_start', weekStart)
        .maybeSingle();

      if (membershipError) return;
      if (!membership) {
        setMembers([]);
        setMyRank(null);
        return;
      }

      const { data: rows } = await supabase
        .rpc('get_league_group_leaderboard', {
          p_group_id: membership.group_id,
          p_week_start: weekStart,
        });

      if (rows) {
        setMembers(rows as LeagueMember[]);
        const idx = (rows as LeagueMember[]).findIndex(m => m.user_id === userId);
        setMyRank(idx >= 0 ? idx + 1 : null);
      }
    } catch {
      // silently swallow — loading will be cleared in finally
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { fetch(); }, [fetch]);

  return { members, myTier, myRank, loading, refresh: fetch };
}
