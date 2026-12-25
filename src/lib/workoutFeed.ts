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

// Workouts that can still be counted in a challenge: logged by hand, in no challenge yet, and without a photo.
// Photos stay personal because they live in a bucket that team members cannot open.
export async function fetchUncountedWorkouts(userId: string, date: string) {
  const { data, error } = await supabase.from('workout_posts').select('id, activity_type')
    .eq('user_id', userId).eq('workout_date', date).eq('source', 'manual')
    .is('challenge_id', null).is('media_url', null).is('parent_workout_id', null)
    .order('posted_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as Pick<WorkoutPost, 'id' | 'activity_type'>[];
}

export async function countWorkoutsInChallenge(ids: string[], challengeId: string) {
  const { data, error } = await supabase.from('workout_posts').update({ challenge_id: challengeId })
    .in('id', ids).is('challenge_id', null).select('id');
  if (error) throw error;
  // Row-level security can filter an update to nothing without reporting an error.
  if (!data?.length) throw new Error('No workout was updated');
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
