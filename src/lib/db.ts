import { supabase } from './supabase';
import { logger } from './logger';
import { toLocalDate } from './dateUtils';

/** Returns the challenge_id of the user's first active challenge, or null. */
export async function getActiveChallengeId(userId: string): Promise<string | null> {
  if (!userId) return null;
  const today = toLocalDate(new Date());
  const { data, error } = await supabase
    .from('challenge_participants')
    .select('challenge_id, fitness_challenges!inner(status)')
    .eq('user_id', userId)
    .eq('fitness_challenges.status', 'active')
    .lte('fitness_challenges.start_date', today)
    .gte('fitness_challenges.end_date', today)
    .order('joined_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error && error.code !== 'PGRST116') {
    logger.warn('[db] getActiveChallengeId failed', error.message);
  }

  // PostgREST join returns nested object — extract the scalar field
  return (data as { challenge_id: string } | null)?.challenge_id ?? null;
}
