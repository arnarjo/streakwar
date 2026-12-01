import { useState, useCallback, useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { supabase } from '../lib/supabase';
import type { LeaderboardEntry } from '../types/database';
import { startOfLocalWeek, toLocalDate } from '../lib/dateUtils';

const ALL_COLS = 'id, username, full_name, total_points';

export function useLeaderboard(userId: string) {
  const [globalBoard,  setGlobalBoard]  = useState<LeaderboardEntry[]>([]);
  const [friendsBoard, setFriendsBoard] = useState<LeaderboardEntry[]>([]);
  const [following,    setFollowing]    = useState<Set<string>>(new Set());
  const [myGlobalRank, setMyGlobalRank] = useState<number | null>(null);
  const [rival,        setRival]        = useState<LeaderboardEntry | null>(null);
  const [rivalDiff,    setRivalDiff]    = useState<number>(0);
  const [loading,      setLoading]      = useState(false);
  const friendsRequest = useRef(0);
  const pendingFollows = useRef(new Set<string>());

  // ── Who the user follows ─────────────────────────────────────
  const fetchFollowing = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase
      .from('friendships')
      .select('following_id')
      .eq('follower_id', userId);
    if (!error && data) setFollowing(new Set(data.map((f: { following_id: string }) => f.following_id)));
  }, [userId]);

  // ── All-time top-100 ─────────────────────────────────────────
  const fetchGlobal = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    const { data } = await supabase
      .from('profiles')
      .select(ALL_COLS)
      .order('total_points', { ascending: false })
      .order('id')
      .limit(100);
    const board = (data ?? []) as LeaderboardEntry[];
    setGlobalBoard(board);
    const idx = board.findIndex(p => p.id === userId);
    setMyGlobalRank(idx >= 0 ? idx + 1 : null);
    setLoading(false);
  }, [userId]);

  // Home uses weekly standings to find the next rival.
  const fetchWeekly = useCallback(async () => {
    if (!userId) return;
    const { data } = await supabase
      .rpc('get_weekly_leaderboard', { week_start: toLocalDate(startOfLocalWeek()) });
    const board = (data ?? []) as LeaderboardEntry[];
    const idx = board.findIndex((p: LeaderboardEntry) => p.id === userId);

    // Rival = the person ranked just above you on the weekly board
    if (idx > 0) {
      const r = board[idx - 1];
      setRival(r);
      setRivalDiff(Math.max(0, (r.weekly_points ?? 0) - (board[idx]?.weekly_points ?? 0)));
    } else {
      setRival(null);
      setRivalDiff(0);
    }
  }, [userId]);

  // ── Friends board ────────────────────────────────────────────
  // Uses the already-fetched `following` set instead of issuing a second
  // identical query against the friendships table.  fetchFollowing must run
  // first (its useEffect fires on mount), so `following` is populated before
  // callers like follow/unfollow trigger fetchFriends.
  const fetchFriends = useCallback(async () => {
    if (!userId) return;
    const ids = [...following, userId];
    const request = ++friendsRequest.current;
    const { data, error } = await supabase
      .from('profiles')
      .select(ALL_COLS)
      .in('id', ids)
      .order('total_points', { ascending: false }).order('id');
    if (request === friendsRequest.current && !error && data) setFriendsBoard(data as LeaderboardEntry[]);
  }, [userId, following]);

  // ── Follow / unfollow ────────────────────────────────────────
  const changeFollowing = useCallback(async (targetId: string, add: boolean) => {
    if (!userId || pendingFollows.current.has(targetId)) return;
    pendingFollows.current.add(targetId);
    try {
      const table = supabase.from('friendships');
      const { error } = add
        ? await table.insert({ follower_id: userId, following_id: targetId })
        : await table.delete().eq('follower_id', userId).eq('following_id', targetId);
      if (error && !(add && error.code === '23505')) throw error;
      setFollowing(previous => {
        const next = new Set(previous);
        if (add) next.add(targetId);
        else next.delete(targetId);
        return next;
      });
    } catch {
      Alert.alert('Could not update friends', 'Please try again.');
    } finally {
      pendingFollows.current.delete(targetId);
    }
  }, [userId]);

  useEffect(() => { fetchFollowing(); }, [fetchFollowing]);

  return {
    globalBoard, friendsBoard,
    following, myGlobalRank,
    rival, rivalDiff,
    loading,
    fetchGlobal, fetchWeekly, fetchFriends,
    follow: (id: string) => changeFollowing(id, true),
    unfollow: (id: string) => changeFollowing(id, false),
  };
}
