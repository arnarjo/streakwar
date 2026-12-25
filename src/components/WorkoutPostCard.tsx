import React, { useState, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Image,
  Modal, FlatList, Alert, ActivityIndicator,
  Animated,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ACTIVITY_LABELS, REACTIONS, SOURCE_LABELS } from '../types/database';
import { WORKOUT_CHEERS, isWorkoutCheer, type WorkoutCheer } from '../lib/workoutCheers';
import type { WorkoutPost, WorkoutComment } from '../types/database';
import { format, formatDistanceToNow, isToday, parseISO } from 'date-fns';
import { C, F } from '../theme';
import { getInitials } from '../lib/utils';
import { supabase } from '../lib/supabase';

type Props = {
  post: WorkoutPost;
  compact?: boolean;
  currentUserId?: string;
  onReact: (postId: string, reaction: string) => void;
  onFetchComments: (postId: string) => Promise<WorkoutComment[]>;
  onAddComment: (postId: string, content: WorkoutCheer) => Promise<{ error: string | null }>;
  onEdit?: (post: WorkoutPost) => void;
  onDelete?: (postId: string) => Promise<{ error: string | null }>;
  onBlock?: () => void;
};

const distanceFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

export default function WorkoutPostCard({ post, compact, currentUserId, onReact, onFetchComments, onAddComment, onEdit, onDelete, onBlock }: Props) {
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [reactPicker, setReactPicker] = useState(false);
  const [comments, setComments] = useState<WorkoutComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const sending = useRef(false);
  const request = useRef(0);

  const postedAt = post.posted_at ? new Date(post.posted_at) : null;
  const timeAgo = postedAt && !isNaN(postedAt.getTime())
    ? formatDistanceToNow(postedAt, { addSuffix: true })
    : '';
  const isOwnPost = !!currentUserId && currentUserId === post.user_id;
  const isStravaImport = post.source === 'strava';

  async function report(kind: 'workout' | 'comment' | 'user', id: string) {
    const { error } = await supabase.from('content_reports').insert({ kind, target_id: id });
    if (error && error.code !== '23505') {
      Alert.alert('Could not send report', 'Please try again.');
      return;
    }
    Alert.alert('Report received', 'Thank you for letting us know.');
  }

  function confirmBlock(userId: string) {
    Alert.alert('Block this user?', 'Their workouts, comments and messages will be hidden. You can unblock them in Profile.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Block user', style: 'destructive', onPress: async () => {
        const { error } = await supabase.from('user_blocks').insert({ blocked_id: userId });
        if (error && error.code !== '23505') {
          Alert.alert('Could not block user', 'Please try again.');
          return;
        }
        setComments(previous => previous.filter(comment => comment.user_id !== userId));
        onBlock?.();
      } },
    ]);
  }

  function showPostMenu() {
    if (!isOwnPost) {
      Alert.alert('Workout', undefined, [
        { text: 'Report…', onPress: () => Alert.alert('Report', 'What would you like to report?', [
          { text: 'Workout', onPress: () => void report('workout', post.id) },
          { text: 'User', onPress: () => void report('user', post.user_id) },
          { text: 'Cancel', style: 'cancel' },
        ]) },
        { text: 'Block user', onPress: () => confirmBlock(post.user_id) },
        { text: 'Cancel', style: 'cancel' },
      ]);
      return;
    }
    Alert.alert('Workout', undefined, [
      // A copy follows its original, so only the original can be edited.
      ...(onEdit && !post.parent_workout_id ? [{ text: 'Edit', onPress: () => onEdit(post) }] : []),
      {
        text: 'Delete', style: 'destructive', onPress: () =>
          Alert.alert('Delete workout', post.parent_workout_id
            ? 'It stops counting in this challenge. Your original workout stays.' : 'This cannot be undone.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete', style: 'destructive', onPress: async () => {
              try {
                const result = await onDelete?.(post.id);
                if (result?.error) Alert.alert('Workout deletion', result.error);
              } catch {
                Alert.alert('Deletion unconfirmed', 'Refresh your feed to check whether this workout was deleted.');
              }
            } },
          ]),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  async function loadCheers() {
    const id = ++request.current;
    setCommentsLoading(true);
    setLoadError(false);
    try {
      const data = await onFetchComments(post.id);
      if (id === request.current) setComments(data.filter(row => isWorkoutCheer(row.content)));
    } catch {
      if (id === request.current) setLoadError(true);
    } finally {
      if (id === request.current) setCommentsLoading(false);
    }
  }

  function openCheers() {
    setComments([]);
    setFeedback('');
    setCommentsOpen(true);
    void loadCheers();
  }

  async function sendCheer(phrase: WorkoutCheer) {
    if (sending.current) return;
    sending.current = true;
    setSubmitting(true);
    setFeedback('');
    try {
      const { error } = await onAddComment(post.id, phrase);
      if (error) { setFeedback(error); return; }
      setFeedback('Cheer sent!');
      await loadCheers();
    } catch {
      setFeedback('Could not send your cheer. Please try again.');
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  const reactionScale = useRef(new Map<string, Animated.Value>()).current;
  function getReactionScale(key: string) {
    if (!reactionScale.has(key)) reactionScale.set(key, new Animated.Value(1));
    return reactionScale.get(key)!;
  }
  function animateReaction(key: string) {
    const scale = getReactionScale(key);
    Animated.sequence([
      Animated.spring(scale, { toValue: 1.35, useNativeDriver: true, tension: 200, friction: 6 }),
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, tension: 200, friction: 6 }),
    ]).start();
  }

  const initials = getInitials(post.profile?.full_name ?? post.profile?.username);
  const sourceLabel = SOURCE_LABELS[post.source];
  const activityDate = post.workout_date ? parseISO(post.workout_date) : null;
  const timeLabel = post.source !== 'manual' && activityDate && !Number.isNaN(activityDate.getTime())
    ? (isToday(activityDate) ? 'Today' : format(activityDate, 'MMM d, yyyy'))
    : timeAgo;
  const postDetails = [timeLabel, sourceLabel].filter(Boolean).join(' · ');

  type Metric = { icon: string; value: string; unit: string };
  const metrics: Metric[] = [];
  if (post.duration_minutes) metrics.push({ icon: '⏱️', value: String(post.duration_minutes), unit: 'min' });
  if (post.steps) metrics.push({ icon: '👟', value: post.steps.toLocaleString(), unit: 'steps' });
  if (post.distance_km && post.distance_km > 0 && Number.isFinite(post.distance_km)) {
    metrics.push({ icon: '📍', value: post.distance_km < 0.005 ? '<0.01' : distanceFormat.format(post.distance_km), unit: 'km' });
  }

  return (
    <View style={compact ? s.feedEntry : s.card}>
      <View style={s.header}>
        <View style={s.avatar}>
          {post.profile?.avatar_url
            ? <Image source={{ uri: post.profile.avatar_url }} style={s.avatarImg} />
            : <Text style={s.avatarText}>{initials}</Text>
          }
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.name}>{post.profile?.full_name ?? post.profile?.username}</Text>
          <Text style={s.meta}>
            {ACTIVITY_LABELS[post.activity_type]}
            {post.challenge ? ` · ${post.challenge.name}` : ''}
          </Text>
          {!!postDetails && <Text style={s.time}>{postDetails}</Text>}
        </View>
        {!!currentUserId && !isStravaImport && (
          <TouchableOpacity
            onPress={showPostMenu}
            style={s.menu}
            accessibilityLabel="More options"
            accessibilityRole="button"
          >
            <Text style={s.menuDots}>⋯</Text>
          </TouchableOpacity>
        )}
      </View>

      {post.points_awarded > 0 && (
        <View style={s.statsRow}>
          <View style={[s.statPill, s.pointsPill]}>
            <Text style={[s.statText, { color: C.primary }]}>+{post.points_awarded} pts</Text>
          </View>
        </View>
      )}

      {post.caption ? <Text numberOfLines={4} style={s.caption}>{post.caption}</Text> : null}

      {metrics.length > 0 && (
        <View style={[s.metricStrip, compact && s.feedMetrics]}>
          {metrics.map((m, i) => (
            <View key={i} style={s.metricItem}>
              <Text style={s.metricIcon}>{m.icon}</Text>
              <Text style={s.metricValue}>{m.value}</Text>
              <Text style={s.metricUnit}>{m.unit}</Text>
            </View>
          ))}
        </View>
      )}

      {post.media_url && post.media_type === 'photo' && (
        <Image source={{ uri: post.media_url }} style={s.media} resizeMode="cover" />
      )}

      <View style={[s.reactionsRow, compact && s.feedReactions]}>
        <View style={s.reactRow}>
          {REACTIONS.map(emoji => {
            const count = post.reaction_counts?.[emoji] ?? 0;
            const active = post.my_reaction === emoji;
            // Feed: hide unused reactions until the picker is opened, to cut repeated emoji rows.
            if (compact && !reactPicker && !count && !active) return null;
            return (
              <Animated.View key={emoji} style={{ transform: [{ scale: getReactionScale(emoji) }] }}>
                <TouchableOpacity
                  style={[s.reactBtn, compact && s.feedReaction, active && s.reactBtnActive]}
                  onPress={() => { animateReaction(emoji); onReact(post.id, emoji); setReactPicker(false); }}
                  activeOpacity={0.7}
                  accessibilityLabel={`React with ${emoji}`}
                  accessibilityRole="button"
                >
                  <Text style={s.reactEmoji}>{emoji}</Text>
                  {count > 0 && <Text style={[s.reactCount, active && { color: C.primary }]}>{count}</Text>}
                </TouchableOpacity>
              </Animated.View>
            );
          })}
          {compact && !reactPicker && (
            <TouchableOpacity
              style={[s.reactBtn, s.feedReaction]}
              onPress={() => setReactPicker(true)}
              accessibilityLabel="Add a reaction"
              accessibilityRole="button"
            >
              <Text style={s.reactAdd}>{post.my_reaction ? '+' : '🔥 React'}</Text>
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity
          style={s.commentBtn}
          onPress={openCheers}
          accessibilityLabel={`Workout cheers, ${post.comment_count ?? 0}`}
          accessibilityRole="button"
        >
          <Text style={s.commentBtnText}>
            Cheers{post.comment_count ? ` · ${post.comment_count}` : ''}
          </Text>
        </TouchableOpacity>
      </View>

      <Modal visible={commentsOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setCommentsOpen(false)}>
        <SafeAreaProvider>
          <SafeAreaView style={s.commentsModal}>
            <View style={s.commentsHeader}>
              <Text style={s.commentsTitle} accessibilityRole="header">Workout cheers</Text>
              <TouchableOpacity style={s.closeButton} onPress={() => setCommentsOpen(false)} accessibilityRole="button" accessibilityLabel="Close cheers">
                <Text style={s.commentsClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <FlatList
              data={comments}
              keyExtractor={item => item.id}
              contentContainerStyle={s.cheerList}
              ListHeaderComponent={<View style={s.cheerHeader}>
                <Text style={s.commentContent}>Tap a phrase to send a cheer.</Text>
                <View style={s.phrases}>
                  {WORKOUT_CHEERS.map(phrase => (
                    <TouchableOpacity key={phrase} style={s.phrase} disabled={submitting}
                      accessibilityRole="button" accessibilityState={{ disabled: submitting }} onPress={() => sendCheer(phrase)}>
                      <Text style={s.phraseText}>{phrase}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                {!!feedback && <Text accessibilityLiveRegion="polite" style={s.commentContent}>{feedback}</Text>}
                <Text style={s.commentsTitle} accessibilityRole="header">Recent cheers</Text>
                {commentsLoading && <ActivityIndicator color={C.primary} accessibilityLabel="Loading cheers" />}
                {loadError && <TouchableOpacity style={s.retry} accessibilityRole="button" onPress={loadCheers}>
                  <Text style={s.commentContent}>Couldn’t load cheers. Tap to retry.</Text>
                </TouchableOpacity>}
              </View>}
              renderItem={({ item }) => (
                <View style={s.commentItem}>
                  <Text style={s.commentAuthor}>{item.profile?.username ?? 'Member'}</Text>
                  <Text style={s.commentContent}>{item.content}</Text>
                  {currentUserId && currentUserId !== item.user_id && (
                    <TouchableOpacity accessibilityRole="button" onPress={() => Alert.alert('Cheer', undefined, [
                      { text: 'Report cheer', onPress: () => void report('comment', item.id) },
                      { text: 'Block user', onPress: () => confirmBlock(item.user_id) },
                      { text: 'Cancel', style: 'cancel' },
                    ])}>
                      <Text style={s.muted}>Cheer options</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
              ListEmptyComponent={!loadError && !commentsLoading ? <Text style={s.muted}>No cheers yet.</Text> : null}
            />
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: C.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.border,
    marginBottom: 12,
    overflow: 'hidden',
    padding: 15,
  },
  feedEntry: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.borderAlt },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 0,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.primary + '30',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImg: { width: 40, height: 40, borderRadius: 20 },
  avatarText: { fontSize: 15, fontWeight: '700', fontFamily: F.bold, color: C.primary },
  name: { fontSize: 14, fontWeight: '700', fontFamily: F.bold, color: C.text },
  meta: { fontSize: 12, color: C.muted, marginTop: 1, fontFamily: F.ui },
  time: { fontSize: 11, color: C.muted, marginTop: 3, fontFamily: F.ui },
  menu: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'flex-end' },
  menuDots: { fontSize: 21, color: C.muted, fontFamily: F.bold },

  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  statPill: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pointsPill: { backgroundColor: C.primary + '15' },
  statText: { fontSize: 12, color: C.text, fontWeight: '600', fontFamily: F.medium },

  caption: {
    fontSize: 14,
    color: C.text,
    paddingTop: 10,
    paddingBottom: 0,
    lineHeight: 20,
    fontFamily: F.ui,
  },
  media: {
    width: '100%',
    height: 240,
    marginTop: 10,
    marginBottom: 0,
    borderRadius: 12,
  },

  metricStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 18,
    marginTop: 13,
    paddingTop: 13,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.06)',
  },
  feedMetrics: { borderTopWidth: 0, paddingTop: 0, marginTop: 10, gap: 13 },
  metricItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metricIcon: { fontSize: 14 },
  metricValue: { fontSize: 16, fontWeight: '700', fontFamily: F.bold, color: C.text, fontVariant: ['tabular-nums'] },
  metricUnit: { fontSize: 12, color: C.muted, fontFamily: F.ui },

  reactionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: C.border,
    gap: 4,
  },
  feedReactions: { borderTopWidth: 0, paddingTop: 0, marginTop: 2 },
  reactRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 2, flex: 1 },
  reactBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: 11, paddingHorizontal: 8, paddingVertical: 6, minWidth: 44, minHeight: 44, borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)' },
  feedReaction: { backgroundColor: 'transparent', borderColor: 'transparent' },
  reactBtnActive: { backgroundColor: C.primary + '15', borderColor: C.primary + '40' },
  reactEmoji: { fontSize: 16 },
  reactAdd: { fontSize: 13, fontFamily: F.medium, color: C.muted },
  reactCount: { fontSize: 12, fontWeight: '700', fontFamily: F.bold, color: C.muted },
  commentBtn: { padding: 6, minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' },
  commentBtnText: { fontSize: 13, color: C.muted, fontWeight: '600', fontFamily: F.medium },

  muted: { color: C.muted, fontSize: 14 },

  commentsModal: { flex: 1, backgroundColor: C.bg },
  commentsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  commentsTitle: { fontSize: 17, fontWeight: '700', fontFamily: F.bold, color: C.text },
  commentsClose: { fontSize: 20, color: C.muted, padding: 4, fontFamily: F.ui },
  commentItem: { gap: 3 },
  commentAuthor: { fontSize: 13, fontWeight: '700', fontFamily: F.bold, color: C.primary },
  commentContent: { fontSize: 14, color: C.text, lineHeight: 20, fontFamily: F.ui },
  closeButton: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' },
  cheerList: { padding: 18, gap: 14 },
  cheerHeader: { gap: 14 },
  phrases: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  phrase: { backgroundColor: C.card, borderWidth: 1, borderColor: C.borderAlt, borderRadius: 22, minHeight: 44, paddingVertical: 10, paddingHorizontal: 15, justifyContent: 'center' },
  phraseText: { color: C.primary, fontSize: 15, fontFamily: F.bold },
  retry: { minHeight: 44, justifyContent: 'center' },
});
