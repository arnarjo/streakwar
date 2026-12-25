import { useState, useCallback, useRef, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import type { WorkoutPost, WorkoutComment, ActivityType, WorkoutSource } from '../types/database';
import * as ImagePicker from 'expo-image-picker';
import { File } from 'expo-file-system';
import { uuid } from 'expo-modules-core';
import { COOPERATIVE_MEDIA_BUCKET } from '../lib/cooperativeChallenge';
import { fetchSyncedDay, workoutInteractions, workoutPostQuery } from '../lib/workoutFeed';
import { WORKOUT_CHEERS, isWorkoutCheer, type WorkoutCheer } from '../lib/workoutCheers';

type FeedOptions = {
  challengeId?: string;
  live?: boolean;
  // null selects the latest synced day. Omission selects social posts.
  syncedThrough?: string | null;
};

const MEDIA_CONTENT_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
} as const;

const WORKOUT_MEDIA_BUCKET = 'workout-media';
type NewWorkout = Pick<WorkoutPost, 'id' | 'user_id' | 'challenge_id' | 'activity_type' | 'duration_minutes' |
  'distance_km' | 'calories' | 'steps' | 'caption' | 'media_url' | 'media_type' | 'workout_date' | 'source'>;
const unconfirmedSave = { error: 'We lost confirmation of your save. Retry to check this workout.', unconfirmed: true };
const MEDIA_BUCKETS = [WORKOUT_MEDIA_BUCKET, COOPERATIVE_MEDIA_BUCKET] as const;
const LEGACY_MEDIA_PREFIX = '/storage/v1/object/public/workout-media/';

function getMediaLocation(reference: string | null) {
  if (!reference) return null;
  for (const bucket of MEDIA_BUCKETS) {
    if (reference.startsWith(bucket + '/')) return { bucket, path: reference.slice(bucket.length + 1) };
  }
  const index = reference.indexOf(LEGACY_MEDIA_PREFIX);
  return index >= 0
    ? { bucket: WORKOUT_MEDIA_BUCKET, path: reference.slice(index + LEGACY_MEDIA_PREFIX.length) }
    : null;
}

export function useWorkoutFeed(userId: string, { challengeId, live = true, syncedThrough }: FeedOptions = {}) {
  const [feed, setFeed] = useState<WorkoutPost[]>([]);
  const [earlierDay, setEarlierDay] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const reactionInFlight = useRef<Set<string>>(new Set());
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const latestRequest = useRef(0);
  const pendingWorkout = useRef<NewWorkout | null>(null);
  const joinedChallenges = useRef(new Set<string>());

  const fetchFeed = useCallback(async () => {
    if (!userId) return;
    const request = ++latestRequest.current;
    setFeedError(null);
    setLoading(true);

    try {
      let posts: WorkoutPost[];
      let previousDay: string | null = null;
      if (syncedThrough !== undefined) {
        const result = await fetchSyncedDay(userId, syncedThrough);
        posts = result.posts;
        previousDay = result.earlierDay;
      } else {
        let query = workoutPostQuery().eq('source', 'manual')
          .order('posted_at', { ascending: false }).limit(50);
        if (challengeId) {
          query = query.eq('challenge_id', challengeId);
        } else {
          const { data: participations, error } = await supabase
            .from('challenge_participants')
            .select('challenge_id')
            .eq('user_id', userId);

          if (error) throw error;
          if (request !== latestRequest.current) return;
          const challengeIds = (participations ?? []).map((p: { challenge_id: string }) => p.challenge_id);
          joinedChallenges.current = new Set(challengeIds);
          // Home shows a workout once, however many challenges it counts in.
          query = query.is('parent_workout_id', null);
          query = challengeIds.length > 0
            ? query.or(`user_id.eq.${userId},challenge_id.in.(${challengeIds.join(',')})`)
            : query.eq('user_id', userId);
        }
        const { data, error } = await query;
        if (error) throw error;
        posts = (data ?? []) as WorkoutPost[];
      }
      if (request !== latestRequest.current) return;
      if (!posts.length) {
        setFeed([]);
        setEarlierDay(null);
        return;
      }

      const postIds = posts.map(post => post.id);
      const mediaByPost = new Map(posts.map(post => [post.id, getMediaLocation(post.media_url)]));
      const [{ reactions, comments }, signedMedia] = await Promise.all([
        workoutInteractions(postIds),
        Promise.all(MEDIA_BUCKETS.map(async bucket => {
          const paths = new Set<string>();
          for (const media of mediaByPost.values()) {
            if (media?.bucket === bucket) paths.add(media.path);
          }
          if (!paths.size) return [];
          const { data } = await supabase.storage.from(bucket).createSignedUrls([...paths], 600);
          return (data ?? []).flatMap(item => item.path && item.signedUrl
            ? [[bucket + '/' + item.path, item.signedUrl] as const]
            : []);
        })),
      ]);
      if (request !== latestRequest.current) return;

      const reactionsByPost = new Map<string, { counts: Record<string, number>; myReaction: string | null }>();
      for (const reaction of reactions) {
        const entry = reactionsByPost.get(reaction.post_id) ?? { counts: {}, myReaction: null };
        entry.counts[reaction.reaction] = (entry.counts[reaction.reaction] ?? 0) + 1;
        if (reaction.user_id === userId) entry.myReaction = reaction.reaction;
        reactionsByPost.set(reaction.post_id, entry);
      }

      const commentCounts = new Map<string, number>();
      for (const comment of comments) {
        commentCounts.set(comment.post_id, (commentCounts.get(comment.post_id) ?? 0) + 1);
      }

      const privateUrls = new Map(signedMedia.flat());
      setEarlierDay(previousDay);
      setFeed(posts.map(post => {
        const reaction = reactionsByPost.get(post.id);
        const media = mediaByPost.get(post.id);
        return {
          ...post,
          media_url: media ? privateUrls.get(media.bucket + '/' + media.path) ?? null : null,
          reaction_counts: reaction?.counts ?? {},
          my_reaction: reaction?.myReaction ?? null,
          comment_count: commentCounts.get(post.id) ?? 0,
        };
      }));
    } catch {
      if (request === latestRequest.current) {
        setFeedError('Could not load feed. Pull to refresh.');
      }
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [challengeId, userId, syncedThrough]);

  useEffect(() => {
    setFeed([]);
    setEarlierDay(null);
    joinedChallenges.current.clear();
    setFeedError(null);
    setLoading(false);
    return () => { latestRequest.current++; };
  }, [challengeId, userId, syncedThrough]);

  useEffect(() => {
    if (!userId || !live) return;

    const personal = syncedThrough !== undefined;
    const filter = personal ? `user_id=eq.${userId}` : 'source=eq.manual';
    const channel = supabase
      .channel(`workout-feed-${userId}-${personal ? 'synced' : challengeId ?? 'home'}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'workout_posts', filter },
        ({ new: post }) => {
          if (personal) {
            if (post.source === 'manual' || post.parent_workout_id || post.external_activity_id?.startsWith('steps_')) return;
            if (syncedThrough && post.workout_date > syncedThrough) return;
          } else {
            if (post.source !== 'manual') return;
            if (challengeId && post.challenge_id !== challengeId) return;
            if (!challengeId && post.user_id !== userId && !joinedChallenges.current.has(post.challenge_id)) return;
          }
          clearTimeout(debounceTimer.current);
          debounceTimer.current = setTimeout(fetchFeed, 1500);
        }
      )
      .subscribe();

    return () => {
      clearTimeout(debounceTimer.current);
      supabase.removeChannel(channel);
    };
  }, [challengeId, fetchFeed, live, userId, syncedThrough]);

  async function toggleReaction(postId: string, reaction: string): Promise<void> {
    if (reactionInFlight.current.has(postId)) return;
    reactionInFlight.current.add(postId);

    const post = feed.find(p => p.id === postId);
    const currentReaction = post?.my_reaction ?? null;
    const removing = currentReaction === reaction;

    const prevFeed = feed;

    // Optimistic update first for instant UI response
    setFeed(prev =>
      prev.map(p => {
        if (p.id !== postId) return p;
        const counts = { ...(p.reaction_counts ?? {}) };
        if (currentReaction) counts[currentReaction] = Math.max(0, (counts[currentReaction] ?? 1) - 1);
        if (!removing) counts[reaction] = (counts[reaction] ?? 0) + 1;
        return { ...p, reaction_counts: counts, my_reaction: removing ? null : reaction };
      })
    );

    try {
      if (removing) {
        const { error } = await supabase.from('workout_reactions').delete()
          .eq('post_id', postId).eq('user_id', userId).eq('reaction', reaction);
        if (error) setFeed(prevFeed);
      } else {
        const { error: delError } = await supabase.from('workout_reactions').delete()
          .eq('post_id', postId).eq('user_id', userId);
        if (delError) { setFeed(prevFeed); return; }
        const { error: insError } = await supabase.from('workout_reactions').insert({ post_id: postId, user_id: userId, reaction });
        if (insError) setFeed(prevFeed);
      }
    } catch (err) {
      setFeed(prevFeed);
    } finally {
      reactionInFlight.current.delete(postId);
    }
  }

  async function fetchComments(postId: string): Promise<WorkoutComment[]> {
    const { data, error } = await supabase
      .from('workout_comments')
      .select('*, profile:profiles(username)')
      .eq('post_id', postId)
      .in('content', WORKOUT_CHEERS)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
    if (error) throw error;
    return data ?? [];
  }

  async function addComment(postId: string, content: WorkoutCheer): Promise<{ error: string | null }> {
    if (!isWorkoutCheer(content)) return { error: 'Choose one of the available cheers.' };
    const { error } = await supabase
      .from('workout_comments')
      .insert({ post_id: postId, user_id: userId, content });
    if (error) return { error: 'Could not send your cheer. Please try again.' };

    setFeed(prev =>
      prev.map(p => p.id === postId ? { ...p, comment_count: (p.comment_count ?? 0) + 1 } : p)
    );
    return { error: null };
  }

  async function logWorkout(params: {
    activity_type: ActivityType;
    duration_minutes: number | null;
    distance_km: number | null;
    calories: number | null;
    steps: number | null;
    caption: string;
    challenge_id: string | null;
    workout_date: string;
    source: WorkoutSource;
    imageUri?: string;
    cooperative?: boolean;
  }): Promise<{ error: string | null; unconfirmed?: boolean; id?: string }> {
    if (pendingWorkout.current?.user_id === userId) {
      const pending = pendingWorkout.current;
      try {
        const { data, error } = await supabase.from('workout_posts').select('id')
          .eq('user_id', userId).eq('id', pending.id).maybeSingle();
        if (error) return unconfirmedSave;
        if (data) {
          pendingWorkout.current = null;
          return { error: null, id: pending.id };
        }
      } catch {
        return unconfirmedSave;
      }
      return saveWorkoutRow(pending);
    }
    const id = uuid.v4();
    let media_url: string | null = null;

    if (params.imageUri) {
      const ext = params.imageUri.split(/[?#]/)[0].split('.').pop()?.toLowerCase();
      const mimeType = MEDIA_CONTENT_TYPES[ext as keyof typeof MEDIA_CONTENT_TYPES];
      if (typeof mimeType !== 'string') {
        return { error: 'This file type is not supported. Choose another attachment.' };
      }
      if (params.cooperative && !params.challenge_id) return { error: 'Choose a challenge first.' };
      const filename = `${id}.${ext}`;
      const path = params.cooperative
        ? `${params.challenge_id}/${userId}/${filename}`
        : `${userId}/${filename}`;
      const bucket = params.cooperative ? COOPERATIVE_MEDIA_BUCKET : WORKOUT_MEDIA_BUCKET;
      const file = new File(params.imageUri);
      if (file.size > 20 * 1024 * 1024) return { error: 'Choose an attachment under 20 MB.' };
      const body = await file.arrayBuffer();
      const { error: uploadError } = await supabase.storage.from(bucket).upload(path, body, { contentType: mimeType });

      if (uploadError) {
        return { error: 'Could not upload the attachment. Try again or remove it to save your workout.' };
      }

      media_url = bucket + '/' + path;
    }

    return saveWorkoutRow({
      id,
      user_id: userId,
      challenge_id: params.challenge_id,
      activity_type: params.activity_type,
      duration_minutes: params.duration_minutes,
      distance_km: params.distance_km,
      calories: params.calories,
      steps: params.steps,
      caption: params.caption || null,
      media_url,
      media_type: media_url ? 'photo' : null,
      workout_date: params.workout_date,
      source: params.source,
    });

  }

  async function saveWorkoutRow(row: NewWorkout) {
    pendingWorkout.current = row;
    try {
      const { error, status } = await supabase.from('workout_posts').insert(row);
      if (error) {
        if (!error.code || status >= 500 || status === 408 || error.code === '23505') return unconfirmedSave;
        pendingWorkout.current = null;
        const media = getMediaLocation(row.media_url);
        if (media) await supabase.storage.from(media.bucket).remove([media.path]);
        return { error: 'Could not log workout' };
      }
    } catch {
      return pendingWorkout.current === row ? unconfirmedSave : { error: 'Could not log workout' };
    }
    pendingWorkout.current = null;
    return { error: null, id: row.id };
  }

  async function updateWorkout(postId: string, params: {
    activity_type: ActivityType;
    duration_minutes: number | null;
    distance_km: number | null;
    calories: number | null;
    steps: number | null;
    caption: string;
    workout_date: string;
  }): Promise<{ error: string | null }> {
    const { data, error } = await supabase
      .from('workout_posts')
      .update({
        activity_type: params.activity_type,
        duration_minutes: params.duration_minutes,
        distance_km: params.distance_km,
        calories: params.calories,
        steps: params.steps,
        caption: params.caption || null,
        workout_date: params.workout_date,
      })
      .eq('id', postId)
      .eq('user_id', userId)
      .select('id').maybeSingle();
    if (error) return { error: 'Could not update workout' };
    if (!data) return { error: 'This workout is no longer available to edit. Refresh your feed.' };
    setFeed(prev => prev.map(p => p.id === postId
      ? { ...p, ...params, caption: params.caption || null }
      : p
    ));
    return { error: null };
  }

  async function deleteWorkout(postId: string): Promise<{ error: string | null }> {
    const { data, error } = await supabase
      .from('workout_posts')
      .delete()
      .eq('id', postId)
      .eq('user_id', userId)
      .select('media_url')
      .maybeSingle();
    if (error) return { error: error.code ? 'Could not delete workout.' : 'Refresh your feed to check whether this workout was deleted.' };
    const media = getMediaLocation(data?.media_url ?? null);
    setFeed(prev => prev.filter(p => p.id !== postId));
    if (syncedThrough !== undefined) await fetchFeed();
    if (media) {
      try {
        const { error: removeError } = await supabase.storage.from(media.bucket).remove([media.path]);
        if (removeError) throw removeError;
      } catch {
        return { error: 'The workout was deleted. Removal of the stored photo could not be confirmed.' };
      }
    }
    return { error: null };
  }

  async function pickMedia(): Promise<string | null> {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
      allowsEditing: true,
    });
    if (result.canceled) return null;
    return result.assets[0]?.uri ?? null;
  }

  return { feed, earlierDay, loading, feedError, fetchFeed, toggleReaction, fetchComments, addComment, logWorkout, updateWorkout, deleteWorkout, pickMedia };
}
