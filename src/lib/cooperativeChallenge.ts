import { WORKOUT_SESSION_FILTER } from './utils';
import { supabase } from './supabase';

export const COOPERATIVE_MEDIA_BUCKET = 'friend-challenge-media';

export type CooperativeProgress = {
  user_id: string;
  name: string;
  active_days: number | null;
};

export async function fetchCooperativeProgress(challengeId: string): Promise<CooperativeProgress[]> {
  const { data, error } = await supabase.rpc('get_cooperative_progress', { p_challenge_id: challengeId });
  if (error) throw error;
  return data ?? [];
}

export async function countCooperativeWorkouts(challengeId: string, userId: string, date: string): Promise<number> {
  const { count, error } = await supabase.from('workout_posts')
    .select('id', { count: 'exact', head: true })
    .eq('challenge_id', challengeId)
    .eq('user_id', userId)
    .eq('workout_date', date)
    .neq('source', 'strava')
    .or(WORKOUT_SESSION_FILTER);
  if (error || count === null) throw error ?? new Error('Workout count unavailable');
  return count;
}

export function cooperativeCheckInMessage(player: CooperativeProgress, goal: number): string {
  return (player.active_days ?? 0) >= goal
    ? `You reached your ${goal}-day goal.`
    : `${player.active_days} of ${goal} active days toward your team goal.`;
}
