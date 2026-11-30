import { supabase } from './supabase';

export const STREAK_STEP_GOAL = 7_500;
export const STREAK_WORKOUT_MINUTES = 20;
export const NATIVE_ACTIVITY_SYNCED = 'streakwar:activitySynced';

export type DailyStreakActivity = { steps: number | null; longestMinutes: number };

export function dailyGoalReason(activity: DailyStreakActivity | null): string | null {
  if (!activity) return null;
  const stepsMet = (activity.steps ?? 0) >= STREAK_STEP_GOAL;
  const workoutMet = activity.longestMinutes >= STREAK_WORKOUT_MINUTES;
  const target = STREAK_STEP_GOAL.toLocaleString('en-US');
  if (stepsMet && workoutMet) return `You reached ${target} steps and logged a ${activity.longestMinutes}-minute workout.`;
  if (workoutMet) return `Your ${activity.longestMinutes}-minute workout secured today’s streak.`;
  if (stepsMet) return `You reached ${target} steps. Today’s streak is secure.`;
  return null;
}

// Health Connect saves a daily step total. Taking the maximum also handles legacy
// walking records and challenge copies without adding the same steps twice.
export async function fetchDailyStreakActivity(userId: string, date: string): Promise<DailyStreakActivity> {
  const [walking, workout] = await Promise.all([
    supabase.from('workout_posts').select('steps')
      .eq('user_id', userId).eq('workout_date', date).in('activity_type', ['walk', 'ganga'])
      .neq('source', 'strava')
      .gte('steps', 0).order('steps', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('workout_posts').select('duration_minutes')
      .eq('user_id', userId).eq('workout_date', date).neq('activity_type', 'ganga').neq('source', 'strava')
      .gt('duration_minutes', 0).order('duration_minutes', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (walking.error || workout.error) throw walking.error ?? workout.error;
  return { steps: walking.data?.steps ?? null, longestMinutes: workout.data?.duration_minutes ?? 0 };
}
