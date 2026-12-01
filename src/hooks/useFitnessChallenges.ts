import { useState, useCallback, useRef } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import { logger } from '../lib/logger';
import { toLocalDate } from '../lib/dateUtils';
import type { FitnessChallenge, ScoringMode, RenewalType } from '../types/database';

export function useFitnessChallenges(userId: string) {
  const [myChallenges, setMyChallenges] = useState<FitnessChallenge[]>([]);
  const [loading, setLoading] = useState(false);
  // Tracks whether the component is still mounted so we never call setState
  // after unmount on slow network responses.
  const mountedRef = useRef(true);

  const fetch = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('challenge_participants')
        .select(`
          challenge_id,
          score,
          rank,
          fitness_challenges (
            *,
            creator:profiles!fitness_challenges_created_by_fkey (id, username, full_name, avatar_url),
            challenge_participants(count)
          )
        `)
        .eq('user_id', userId)
        .order('joined_at', { ascending: false });

      if (!mountedRef.current) return;

      if (error) {
        logger.warn('[useFitnessChallenges] fetch error', error.message);
        return;
      }

      if (data) {
        type ParticipantRow = {
          score: number;
          rank: number;
          fitness_challenges: (FitnessChallenge & {
            challenge_participants?: Array<{ count: number | string }>;
          }) | null;
        };
        const challenges = (data as unknown as ParticipantRow[])
          .filter((row) => row.fitness_challenges != null)
          .map((row) => ({
            ...row.fitness_challenges!,
            my_score: row.score,
            my_rank: row.rank,
            participant_count: Number(row.fitness_challenges!.challenge_participants?.[0]?.count ?? 0),
          }));
        setMyChallenges(challenges as unknown as FitnessChallenge[]);
      }
    } catch (error) {
      logger.warn('[useFitnessChallenges] fetch error', error instanceof Error ? error.message : undefined);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [userId]);

  useFocusEffect(useCallback(() => {
    mountedRef.current = true;
    void fetch();
    return () => { mountedRef.current = false; };
  }, [fetch]));

  async function joinByCode(code: string): Promise<{ error: string | null; challenge: FitnessChallenge | null }> {
    const normalized = code.trim().toUpperCase();
    const rpc = /^[A-F0-9]{12}$/.test(normalized) ? 'join_cooperative_challenge' : 'join_private_challenge';
    const { data, error } = await supabase.rpc(rpc, {
      p_code: normalized, p_today: toLocalDate(new Date()),
    });
    if (error) {
      const message = ['This challenge has ended.', 'This challenge is full.', 'Sign in to join a challenge.'].includes(error.message)
        ? error.message
        : 'Could not check this invite. Check your connection and try again.';
      return { error: message, challenge: null };
    }
    if (!data) return { error: 'Invalid or unavailable invite code', challenge: null };
    await fetch();
    return { error: null, challenge: data };
  }

  async function joinPublic(challengeId: string): Promise<{ error: string | null }> {
    const { error } = await supabase
      .from('challenge_participants')
      .insert({ challenge_id: challengeId, user_id: userId });

    if (error) {
      const { data, error: readError } = await supabase.from('challenge_participants')
        .select('id').eq('challenge_id', challengeId).eq('user_id', userId).maybeSingle();
      if (readError) return { error: 'Could not confirm membership. Check your challenges when connected.' };
      if (!data) return { error: error.code === 'P0001' ? 'Challenge is full' : 'Could not join challenge' };
    }
    await fetch();
    return { error: null };
  }

  async function createChallenge(params: {
    name: string;
    description: string;
    start_date: string;
    end_date: string;
    scoring_modes: ScoringMode[];
    points_per_workout: number;
    points_per_1000_steps: number;
    points_per_km: number;
    points_per_30min: number;
    custom_scoring: Record<string, number> | null;
    backlog_days_allowed: number;
    is_public: boolean;
    max_participants?: number | null;
    renewal_type?: RenewalType;
  }): Promise<{ error: string | null; challenge: FitnessChallenge | null }> {
    const { data: challenge, error } = await supabase.rpc('create_user_challenge', { p_details: params });
    if (error || !challenge) return { error: error && !error.code
      ? 'Creation unconfirmed. Check your challenges before trying again.' : 'Could not create challenge', challenge: null };

    await fetch();
    return { error: null, challenge };
  }

  async function createCooperativeChallenge(name: string, today: string): Promise<{ error: string | null; challenge: FitnessChallenge | null }> {
    const { data, error } = await supabase.rpc('create_cooperative_challenge', { p_name: name, p_today: today });
    if (error || !data) {
      return { error: error && !error.code ? 'Creation unconfirmed. Check your challenges before trying again.' :
        'Could not create a cooperative challenge. Please try again.', challenge: null };
    }
    await fetch();
    return { error: null, challenge: data };
  }

  return { myChallenges, loading, refresh: fetch, joinByCode, joinPublic, createChallenge, createCooperativeChallenge };
}
