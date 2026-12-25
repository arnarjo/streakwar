import { supabase } from './supabase';
import { WORKOUT_SESSION_FILTER } from './utils';
import { WORKOUT_CHEERS } from './workoutCheers';
import type { WorkoutPost } from '../types/database';

export function workoutPostQuery() {
  return supabase.from('workout_posts').select(`
    *,
    profile:profiles(id, username, full_name, avatar_url, total_points),
    challenge:fitness_challenges(id, name)
  `);
}

// Workouts logged by hand that day that do not count in this challenge yet, whether personal or in another challenge.
export async function fetchUncountedWorkouts(userId: string, date: string, challengeId: string) {
  const { data, error } = await supabase.from('workout_posts').select('id, activity_type, challenge_id, parent_workout_id')
    .eq('user_id', userId).eq('workout_date', date).eq('source', 'manual')
    .order('posted_at', { ascending: true });
  if (error) throw error;
  const posts = (data ?? []) as Pick<WorkoutPost, 'id' | 'activity_type' | 'challenge_id' | 'parent_workout_id'>[];
  const counted = new Set(posts.filter(post => post.challenge_id === challengeId).map(post => post.parent_workout_id ?? post.id));
  return posts.filter(post => !post.parent_workout_id && !counted.has(post.id));
}

export async function countWorkoutsInChallenge(ids: string[], challengeId: string) {
  // The database copies a workout that is already in another challenge, without its note or photo. Safe to repeat.
  const { data, error } = await supabase.rpc('count_workouts_in_challenge', { p_workout_ids: ids, p_challenge_id: challengeId });
  if (error) throw error;
  if (data !== ids.length) throw new Error('Not every workout was counted');
}

// Keep each PostgREST URL bounded even for an unusually large synced day.
export async function workoutInteractions(postIds: string[]) {
  const reactions: { post_id: string; reaction: string; user_id: string }[] = [];
  const comments: { post_id: string }[] = [];
  for (let i = 0; i < postIds.length; i += 50) {
    const ids = postIds.slice(i, i + 50);
    const [r, c] = await Promise.all([
      supabase.from('workout_reactions').select('post_id, reaction, user_id').in('post_id', ids),
      supabase.from('workout_comments').select('post_id').in('post_id', ids).in('content', WORKOUT_CHEERS),
    ]);
    if (r.error || c.error) throw r.error ?? c.error;
    reactions.push(...(r.data ?? []));
    comments.push(...(c.data ?? []));
  }
  return { reactions, comments };
}

// Read one complete workout day, even when an import spans multiple pages.
// The first row from an earlier day is the cursor for the history button.
export async function fetchSyncedDay(userId: string, through: string | null) {
  const pageSize = 50;
  const posts: WorkoutPost[] = [];
  const seen = new Set<string>();
  let day: string | undefined;
  let lastId: string | undefined;
  for (;;) {
    let query = workoutPostQuery()
      .eq('user_id', userId).neq('source', 'manual').is('parent_workout_id', null)
      .or(WORKOUT_SESSION_FILTER)
      .order('workout_date', { ascending: false }).order('id', { ascending: false })
      .limit(pageSize);
    if (day && lastId) {
      query = query.or(`workout_date.lt.${day},and(workout_date.eq.${day},id.lt.${lastId})`);
    } else if (through) {
      query = query.lte('workout_date', through);
    }
    const { data, error } = await query;
    if (error) throw error;
    const page = (data ?? []) as WorkoutPost[];
    for (const post of page) {
      day ??= post.workout_date;
      if (post.workout_date !== day) return { posts, earlierDay: post.workout_date };
      // Older imports can have multiple challenge rows without a parent link.
      const key = post.external_activity_id ? `${post.source}:${post.external_activity_id}` : post.id;
      if (!seen.has(key)) {
        seen.add(key);
        posts.push(post);
      }
    }
    if (page.length < pageSize) return { posts, earlierDay: null };
    lastId = page[page.length - 1].id;
  }
}
