import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  StatusBar, RefreshControl, Share, Image, Alert, ActivityIndicator, ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import ViewShot from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';
import { useWorkoutFeed } from '../hooks/useWorkoutFeed';
import { useCooperativeProgress } from '../hooks/useCooperativeProgress';
import { CooperativeGoalCard } from '../components/CooperativeGoalCard';
import { toLocalDate } from '../lib/dateUtils';
import { useChallengeMessages, TRASH_TALK_MESSAGES } from '../hooks/useChallengeMessages';
import WorkoutPostCard from '../components/WorkoutPostCard';
import ShareCard from '../components/ShareCard';
import { SkeletonPulse } from '../components/SkeletonPulse';
import type { FitnessChallenge } from '../types/database';
import { ACTIVITY_LABELS, SCORING_MODE_LABELS } from '../types/database';
import { format, parseISO } from 'date-fns';
import { C, F } from '../theme';
import { formatChallengeInvite, getInitials } from '../lib/utils';
import { countWorkoutsInChallenge, fetchUncountedWorkouts } from '../lib/workoutFeed';
import { useChallengeStandings, STANDINGS_PAGE_SIZE } from '../hooks/useChallengeStandings';
import { rankColor } from '../lib/rankUtils';

type Tab = 'leaderboard' | 'feed' | 'banter' | 'info';
const PODIUM_ORDER = [2, 1, 3] as const;
const PODIUM_HEIGHT = { 1: 90, 2: 70, 3: 60 } as const;

export default function ChallengeDetailScreen() {
  const { profile } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'ChallengeDetail'>>();
  const route = useRoute<RouteProp<RootStackParamList, 'ChallengeDetail'>>();
  const challengeId = route.params.challengeId;

  const scope = (profile?.id ?? '') + '/' + challengeId;
  const [loaded, setLoaded] = useState<{ scope: string; challenge: FitnessChallenge | null } | null>(null);
  const challenge = loaded?.scope === scope ? loaded.challenge : null;
  const loadError = loaded?.scope === scope && !loaded.challenge;
  const loadRequest = useRef(0);
  const today = toLocalDate(new Date());
  const cooperativeGoal = challenge?.cooperative_goal_days ?? undefined;
  const goalProgress = useCooperativeProgress(cooperativeGoal ? challengeId : undefined, profile?.id, today);
  const refreshGoal = goalProgress.refresh;
  const [tab, setTab] = useState<Tab>('leaderboard');
  const standings = useChallengeStandings(challengeId, profile?.id ?? '',
    challenge?.id === challengeId && !cooperativeGoal && tab === 'leaderboard');
  const { refresh: loadParticipants } = standings;
  const [refreshing, setRefreshing] = useState(false);
  const [sharingCard, setSharingCard] = useState(false);
  const shareCardRef = useRef<ViewShot>(null);

  const { feed, loading: feedLoading, feedError, fetchFeed, toggleReaction, fetchComments, addComment, deleteWorkout } = useWorkoutFeed(profile?.id ?? '', { challengeId });
  const { messages: banterMessages, sendMessage, fetch: fetchBanter, failed: banterFailed, loading: banterLoading, sending } =
    useChallengeMessages(challengeId, profile?.id ?? '', tab === 'banter');

  const loadChallenge = useCallback(async () => {
    const request = ++loadRequest.current;
    try {
      const { data, error } = await supabase.from('fitness_challenges')
        .select('*').eq('id', challengeId).single();
      if (error || !data) throw new Error('Challenge unavailable');
      if (request === loadRequest.current) setLoaded({ scope, challenge: data });
    } catch {
      if (request === loadRequest.current) setLoaded({ scope, challenge: null });
    }
  }, [challengeId, scope]);

  useEffect(() => {
    loadChallenge();
    fetchFeed();
    return () => { loadRequest.current++; };
  }, [fetchFeed, loadChallenge]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([loadChallenge(), loadParticipants(), fetchFeed(), refreshGoal()]);
    } finally {
      setRefreshing(false);
    }
  }, [fetchFeed, loadChallenge, loadParticipants, refreshGoal]);

  const userId = profile?.id;
  const challengeName = challenge?.name;
  const canCheckIn = !!challenge && challenge.status !== 'completed' && challenge.start_date <= today && today <= challenge.end_date;
  const askedToCount = useRef(false);

  // Someone who already trained today should not start a new challenge at zero. Always ask: the others will see the workout.
  useEffect(() => {
    if (!route.params.justJoined || !canCheckIn || !userId) return;
    let active = true;
    fetchUncountedWorkouts(userId, today, challengeId).then(workouts => {
      if (!active || askedToCount.current || !workouts.length) return;
      askedToCount.current = true;
      const it = workouts.length === 1 ? 'it' : 'them';
      const names = workouts.map(workout => ACTIVITY_LABELS[workout.activity_type].split(' ').slice(1).join(' ')).join(', ');
      const count = (): Promise<void> => countWorkoutsInChallenge(workouts.map(workout => workout.id), challengeId).then(onRefresh, () => {
        Alert.alert('Could not count today’s activity', 'Your workout is still saved.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Try again', onPress: count },
        ]);
      });
      Alert.alert(
        workouts.length === 1 ? 'Count today’s workout?' : `Count today’s ${workouts.length} workouts?`,
        `Already logged today: ${names}. If you count ${it} in “${challengeName}”, everyone in the challenge can see ${it}.`,
        [{ text: 'Not now', style: 'cancel' }, { text: `Count ${it}`, onPress: count }],
      );
    }).catch(() => {}); // The challenge works without this offer.
    return () => { active = false; };
  }, [canCheckIn, challengeId, route.params.justJoined, today, userId]);

  async function shareInvite() {
    if (!challenge) return;
    await Share.share({
      message: formatChallengeInvite(challenge.name, challenge.invite_code),
      title: `Invite to ${challenge.name}`,
    });
  }

  async function shareMyRank() {
    if (!challenge || !myParticipant || !profile) return;
    const canShare = await Sharing.isAvailableAsync();
    if (!canShare) {
      // Fallback to text share if image sharing not available
      await Share.share({
        message: `I'm ${myRank ? `#${myRank} in` : 'competing in'} "${challenge.name}" with ${myParticipant.score} points on StreakWar! 💪`,
      });
      return;
    }
    setSharingCard(true);
    try {
      const uri = await shareCardRef.current?.capture?.();
      if (!uri) throw new Error('Capture failed');
      await Sharing.shareAsync(uri, {
        mimeType: 'image/png',
        dialogTitle: `Share your rank in ${challenge.name}`,
      });
    } catch {
      Alert.alert('Error', 'Could not capture screenshot. Please try again.');
    } finally {
      setSharingCard(false);
    }
  }

  if (loadError) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 }}>
        <Text style={{ color: C.muted, fontSize: 16, textAlign: 'center' }}>Could not load challenge.</Text>
        <TouchableOpacity accessibilityRole="button"
          onPress={loadChallenge}
          style={{ backgroundColor: C.primary, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 }}
        >
          <Text style={{ color: '#000', fontWeight: '700', fontSize: 15 }}>Try again</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" onPress={() => navigation.goBack()} style={s.feedRetry}>
          <Text style={s.feedRetryText}>Go back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const navBar = (
    <View style={s.navBar}>
      <TouchableOpacity onPress={() => navigation.goBack()} style={s.backBtn} accessibilityRole="button" accessibilityLabel="Back">
        <Text style={s.backText}>←</Text>
      </TouchableOpacity>
      <Text style={s.navTitle} numberOfLines={1} accessibilityRole="header">{challengeName ?? route.params.challengeName ?? 'Challenge'}</Text>
      {!!challenge && (
        <TouchableOpacity onPress={shareInvite} style={s.shareBtn} accessibilityRole="button" accessibilityLabel="Share invite code">
          <Text style={s.shareText}>Share</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  if (!challenge) return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      {navBar}
      <View style={s.loading} accessible accessibilityRole="progressbar" accessibilityLabel="Loading challenge">
        <SkeletonPulse height={56} radius={12} />
        <SkeletonPulse height={132} radius={16} />
        {[0, 1, 2].map(row => <SkeletonPulse key={row} height={62} radius={12} />)}
      </View>
    </SafeAreaView>
  );

  const board = standings.snapshot;
  const myParticipant = board?.mine;
  const participants = board?.rows ?? [];
  const page = board?.number ?? 0;
  const podium = page === 0 ? participants.slice(0, 3) : [];
  const rest = participants.slice(podium.length);
  // DB rank stays null until the first points, so prefer the position the podium and list show.
  const myIndex = participants.findIndex(p => p.user_id === profile?.id);
  const myRank = myIndex >= 0 ? page * STANDINGS_PAGE_SIZE + myIndex + 1 : myParticipant?.rank ?? null;


  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />

      {navBar}

      {/* Icon above a one-word label keeps all four tabs on screen at large font sizes */}
      <View style={s.tabs}>
        {(['leaderboard', 'feed', 'banter', 'info'] as Tab[]).map(t => {
          const [icon, label] = t === 'leaderboard' ? (cooperativeGoal ? ['🤝', 'Progress'] : ['🏆', 'Ranks'])
            : t === 'feed' ? ['📸', 'Feed'] : t === 'banter' ? ['💬', 'Banter'] : ['ℹ️', 'Info'];
          return (
            <TouchableOpacity
              key={t}
              style={[s.tab, tab === t && s.tabActive]}
              onPress={() => setTab(t)}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: tab === t }}
            >
              <Text style={[s.tabText, tab === t && s.tabTextActive]} numberOfLines={2} adjustsFontSizeToFit maxFontSizeMultiplier={1.6}>
                {`${icon}\n${label}`}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Leaderboard tab */}
      {tab === 'leaderboard' && !!cooperativeGoal && (
        <ScrollView
          contentContainerStyle={s.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} />}
        >
          <CooperativeGoalCard
            players={goalProgress.players}
            error={goalProgress.error}
            onRetry={goalProgress.refresh}
            userId={profile?.id ?? ''}
            goal={cooperativeGoal}
            checkedInToday={goalProgress.checkedInToday}
            onInvite={shareInvite}
            onLog={canCheckIn ? () => navigation.navigate('LogWorkout', {
              challengeId, challengeName: challenge.name, cooperativeGoal,
              challengeDates: { start: challenge.start_date, end: challenge.end_date },
            }) : undefined}
          />
        </ScrollView>
      )}
      {tab === 'leaderboard' && !cooperativeGoal && (
        <FlatList
          key={page}
          data={rest}
          keyExtractor={p => p.id}
          contentContainerStyle={s.list}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} />}
          ListHeaderComponent={
            <>
              {standings.error && (
                <TouchableOpacity accessibilityRole="button" onPress={loadParticipants}>
                  <Text style={s.pageAction}>Could not load standings. Tap to retry.</Text>
                </TouchableOpacity>
              )}
              {!board && !standings.error && <ActivityIndicator color={C.primary} />}
              {/* My rank card */}
              {myParticipant && (
                <View style={s.myRankCard}>
                  <Text style={s.myRankLabel}>YOUR RANK</Text>
                  <View style={s.myRankRow}>
                    <Text style={myRank ? s.myRankNum : s.myRankPending}>{myRank ? `#${myRank}` : 'Not ranked yet'}</Text>
                    <Text style={s.myRankScore}>{myParticipant.score} pts</Text>
                    <TouchableOpacity style={s.logWorkoutBtn} onPress={() => navigation.navigate('LogWorkout', { challengeId })}>
                      <Text style={s.logWorkoutBtnText}>+ Log Workout</Text>
                    </TouchableOpacity>
                  </View>
                  <TouchableOpacity
                    style={[s.shareRankBtn, sharingCard && s.shareRankBtnBusy]}
                    onPress={shareMyRank}
                    disabled={sharingCard}
                    activeOpacity={0.8}
                  >
                    <Text style={s.shareRankBtnText}>
                      {sharingCard ? '...' : '📤 Share my rank'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Alone in the challenge (e.g. just created it): show the code friends need */}
              {board?.total === 1 && (
                <View style={[s.infoCard, s.waitingCard]}>
                  <Text style={s.infoLabel}>WAITING FOR FRIENDS</Text>
                  <Text style={s.infoValue}>Friends join with this invite code:</Text>
                  <Text style={s.inviteCode} numberOfLines={1} adjustsFontSizeToFit selectable>{challenge.invite_code}</Text>
                  <TouchableOpacity style={s.shareCardBtn} onPress={shareInvite} accessibilityRole="button">
                    <Text style={s.shareCardBtnText}>📤 Share invite code</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Podium */}
              {podium.length > 0 && (
                <View style={s.podium}>
                  {PODIUM_ORDER.map(rank => {
                    const p = podium[rank - 1];
                    if (!p) return <View key={rank} style={s.podiumSlot} />;
                    const name = p.profile?.full_name ?? p.profile?.username ?? 'Participant';
                    const color = rankColor(rank);
                    return (
                      <View key={p.id} style={s.podiumSlot} accessible accessibilityLabel={`Position ${rank}, ${name}, ${p.score} points`}>
                        <Text style={s.podiumScore}>{p.score}</Text>
                        <View style={[s.podiumAvatar, { borderColor: color }]}>
                          {p.profile?.avatar_url
                            ? <Image source={{ uri: p.profile.avatar_url }} style={s.podiumAvatarImg} />
                            : <Text style={[s.podiumAvatarText, { color }]}>{getInitials(name)}</Text>
                          }
                        </View>
                        <View style={[s.podiumBar, { height: PODIUM_HEIGHT[rank], backgroundColor: color + '30', borderColor: color + '60' }]}>
                          <Text style={[s.podiumRankNum, { color }]}>#{rank}</Text>
                        </View>
                        <Text style={s.podiumName} numberOfLines={1}>{p.profile?.username}</Text>
                      </View>
                    );
                  })}
                </View>
              )}

              {rest.length > 0 && (
                <Text style={s.restLabel}>Full leaderboard</Text>
              )}
            </>
          }
          ListFooterComponent={board && board.total > STANDINGS_PAGE_SIZE ? (
            <View style={s.pageNav}>
              <TouchableOpacity accessibilityRole="button" disabled={page === 0}
                onPress={() => standings.setPage(page - 1)}>
                <Text style={[s.pageAction, page === 0 && s.disabled]}>Previous</Text>
              </TouchableOpacity>
              <Text style={s.pageRange}>{page * STANDINGS_PAGE_SIZE + 1}–{page * STANDINGS_PAGE_SIZE + participants.length} of {board.total.toLocaleString('en-US')}</Text>
              <TouchableOpacity accessibilityRole="button" disabled={(page + 1) * STANDINGS_PAGE_SIZE >= board.total}
                onPress={() => standings.setPage(page + 1)}>
                <Text style={[s.pageAction, (page + 1) * STANDINGS_PAGE_SIZE >= board.total && s.disabled]}>Next</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          renderItem={({ item, index }) => {
            const rank = page * STANDINGS_PAGE_SIZE + podium.length + index + 1;
            const initials = (item.profile?.full_name ?? item.profile?.username ?? '?')
              .split(' ').map((w: string) => w[0]).join('').slice(0, 2).toUpperCase();
            const isMe = item.user_id === profile?.id;
            return (
              <View style={[s.rankRow, isMe && s.rankRowMe]}>
                <Text style={s.rankNum}>#{rank}</Text>
                <View style={[s.rankAvatar, isMe && { borderColor: C.primary }]}>
                  <Text style={[s.rankAvatarText, isMe && { color: C.primary }]}>{initials}</Text>
                </View>
                <Text style={[s.rankName, isMe && { color: C.primary }]} numberOfLines={1}>
                  {item.profile?.username}
                  {isMe ? ' (you)' : ''}
                </Text>
                <Text style={s.rankScore}>{item.score} pts</Text>
              </View>
            );
          }}
        />
      )}

      {/* Feed tab */}
      {tab === 'feed' && (
        <FlatList
          data={feed}
          keyExtractor={p => p.id}
          contentContainerStyle={s.list}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={feedLoading} onRefresh={fetchFeed} tintColor={C.primary} />}
          renderItem={({ item }) => (
            <WorkoutPostCard
              post={item}
              currentUserId={profile?.id}
              onReact={toggleReaction}
              onFetchComments={fetchComments}
              onAddComment={addComment}
              onEdit={(post) => navigation.navigate('LogWorkout', { editWorkout: post })}
              onDelete={(postId) => deleteWorkout(postId)}
              onBlock={() => { void fetchFeed(); void fetchBanter(); }}
            />
          )}
          ListHeaderComponent={feedError ? (
            <View style={s.empty} accessibilityLiveRegion="polite">
              <Text style={s.emptyText}>{feedError}</Text>
              <TouchableOpacity onPress={fetchFeed} accessibilityRole="button" style={s.feedRetry}>
                <Text style={s.feedRetryText}>Try again</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          ListEmptyComponent={!feedLoading && !feedError ? (
            <View style={s.empty}>
              <Text style={s.emptyText}>No shared workouts yet. Log a workout in this challenge to share it here.</Text>
            </View>
          ) : null}
        />
      )}

      {/* Banter tab */}
      {tab === 'banter' && (
        <View style={{ flex: 1 }}>
          <View style={s.trashGrid}>
            {Object.entries(TRASH_TALK_MESSAGES).map(([key, text]) => (
              <TouchableOpacity
                key={key}
                style={s.trashBtn}
                accessibilityRole="button"
                disabled={sending}
                onPress={async () => {
                  const error = await sendMessage(key);
                  if (error) Alert.alert('Message', error);
                }}
                activeOpacity={0.75}
              >
                <Text style={s.trashBtnText}>{text}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <FlatList
            data={banterMessages}
            refreshControl={<RefreshControl refreshing={banterLoading} onRefresh={fetchBanter} tintColor={C.primary} />}
            ListHeaderComponent={banterFailed ? <TouchableOpacity accessibilityRole="button" onPress={fetchBanter} style={s.feedRetry}>
              <Text style={s.feedRetryText}>Could not load messages. Tap to retry.</Text>
            </TouchableOpacity> : null}
            keyExtractor={m => m.id}
            contentContainerStyle={s.messageList}
            renderItem={({ item }) => (
              <View style={s.messageRow}>
                <Text style={s.messageSender}>
                  {item.sender?.full_name ?? item.sender?.username ?? 'Unknown'}
                </Text>
                <Text style={s.messageText}>{TRASH_TALK_MESSAGES[item.message_key]}</Text>
              </View>
            )}
            ListEmptyComponent={!banterFailed && !banterLoading ? (
              <View style={s.emptyBanter}>
                <Text style={s.emptyBanterText}>No trash talk yet — send the first shot 💬</Text>
              </View>
            ) : null}
          />
        </View>
      )}

      {/* Info tab */}
      {tab === 'info' && (
        <FlatList
          data={[]}
          keyExtractor={() => ''}
          renderItem={null}
          contentContainerStyle={s.list}
          ListHeaderComponent={
            <View style={{ gap: 12 }}>
              {challenge.description ? (
                <View style={s.infoCard}>
                  <Text style={s.infoLabel}>DESCRIPTION</Text>
                  <Text style={s.infoValue}>{challenge.description}</Text>
                </View>
              ) : null}

              <View style={s.infoCard}>
                <Text style={s.infoLabel}>DURATION</Text>
                <Text style={s.infoValue}>
                  {format(parseISO(challenge.start_date), 'MMM d')} –{' '}
                  {format(parseISO(challenge.end_date), 'MMM d, yyyy')}
                </Text>
              </View>

              <View style={s.infoCard}>
                <Text style={s.infoLabel}>SCORING</Text>
                {challenge.scoring_modes.map(m => (
                  <Text key={m} style={s.infoValue}>{SCORING_MODE_LABELS[m]}</Text>
                ))}
              </View>

              <View style={s.infoCard}>
                <Text style={s.infoLabel}>BACKLOG</Text>
                <Text style={s.infoValue}>Up to {challenge.backlog_days_allowed} days back</Text>
              </View>

              <View style={s.infoCard}>
                <Text style={s.infoLabel}>INVITE CODE</Text>
                <Text style={s.inviteCode} numberOfLines={1} adjustsFontSizeToFit selectable>
                  {challenge.invite_code}
                </Text>
              </View>

              <TouchableOpacity style={s.shareCardBtn} onPress={shareInvite}>
                <Text style={s.shareCardBtnText}>📤 Share invite code</Text>
              </TouchableOpacity>
            </View>
          }
        />
      )}

      {/* Off-screen ShareCard captured by ViewShot — not visible to user */}
      {!cooperativeGoal && myParticipant && profile && (
        <ViewShot
          ref={shareCardRef}
          options={{ format: 'png', quality: 1.0 }}
          style={s.offScreen}
        >
          <ShareCard
            challengeName={challenge.name}
            renewalType={challenge.renewal_type ?? 'none'}
            rank={myRank}
            score={myParticipant.score}
            username={profile.username}
          />
        </ViewShot>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  feedRetry: { padding: 12, minHeight: 48, justifyContent: 'center' },
  feedRetryText: { color: C.primary, fontFamily: F.bold },
  container: { flex: 1, backgroundColor: C.bg },
  loading: { paddingHorizontal: 16, gap: 12 },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
  },
  backBtn: { padding: 12, minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 22, color: C.text },
  navTitle: { flex: 1, fontSize: 17, fontWeight: '700', fontFamily: F.bold, color: C.text },
  shareBtn: { minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 4 },
  shareText: { color: C.primary, fontWeight: '700', fontFamily: F.bold, fontSize: 14 },

  tabs: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 12,
  },
  tab: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  tabActive: { backgroundColor: C.primary + '20', borderWidth: 1, borderColor: C.primary + '40' },
  tabText: { fontSize: 12, color: C.muted, fontWeight: '600', fontFamily: F.medium, textAlign: 'center' },
  tabTextActive: { color: C.primary },

  list: { paddingHorizontal: 16, paddingBottom: 100 },
  empty: { alignItems: 'center', paddingTop: 48 },
  emptyText: { color: C.muted, fontSize: 14 },

  myRankCard: {
    backgroundColor: C.primary + '12',
    borderWidth: 1,
    borderColor: C.primary + '30',
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    gap: 6,
  },
  myRankLabel: { fontSize: 11, fontWeight: '700', fontFamily: F.bold, color: C.primary, letterSpacing: 1 },
  myRankRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  myRankNum: { fontSize: 24, fontWeight: '900', fontFamily: F.disp, color: C.primary },
  myRankPending: { fontSize: 14, fontFamily: F.bold, color: C.primary },
  myRankScore: { fontSize: 16, fontWeight: '600', fontFamily: F.medium, color: C.text, flex: 1 },
  logWorkoutBtn: {
    backgroundColor: C.primary,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  logWorkoutBtnText: { color: '#000', fontWeight: '800', fontFamily: F.disp, fontSize: 12 },

  podium: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    marginBottom: 16,
    paddingHorizontal: 8,
    gap: 4,
  },
  podiumSlot: { flex: 1, alignItems: 'center', gap: 4 },
  podiumScore: { fontSize: 11, color: C.muted, fontWeight: '600', fontFamily: F.medium },
  podiumAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    backgroundColor: C.card,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  podiumAvatarImg: { width: 44, height: 44, borderRadius: 22 },
  podiumAvatarText: { fontSize: 16, fontWeight: '800', fontFamily: F.disp },
  podiumBar: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  podiumRankNum: { fontSize: 16, fontWeight: '900', fontFamily: F.disp, paddingVertical: 4 },
  podiumName: { fontSize: 11, color: C.muted, fontWeight: '600', fontFamily: F.medium, textAlign: 'center' },
  restLabel: { fontSize: 12, fontWeight: '700', fontFamily: F.bold, color: C.muted, letterSpacing: 0.5, marginBottom: 8, marginTop: 4 },

  pageNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pageAction: { color: C.primary, paddingVertical: 14, paddingHorizontal: 6, fontFamily: F.bold },
  pageRange: { color: C.muted, fontFamily: F.medium },
  disabled: { opacity: 0.4 },
  rankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    borderRadius: 12,
    padding: 12,
    marginBottom: 6,
    gap: 10,
    borderWidth: 1,
    borderColor: C.border,
  },
  rankRowMe: { borderColor: C.primary + '40', backgroundColor: C.primary + '08' },
  rankNum: { fontSize: 14, fontWeight: '700', fontFamily: F.bold, color: C.muted, minWidth: 40 },
  rankAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: C.border,
  },
  rankAvatarText: { fontSize: 13, fontWeight: '700', fontFamily: F.bold, color: C.muted },
  rankName: { flex: 1, fontSize: 14, fontWeight: '600', fontFamily: F.medium, color: C.text },
  rankScore: { fontSize: 14, fontWeight: '800', fontFamily: F.disp, color: C.text },

  infoCard: {
    backgroundColor: C.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
    gap: 4,
  },
  infoLabel: { fontSize: 11, fontWeight: '700', fontFamily: F.bold, color: C.muted, letterSpacing: 1.5 },
  infoValue: { fontSize: 14, color: C.text, lineHeight: 20 },
  inviteCode: { fontSize: 20, fontWeight: '800', letterSpacing: 4, color: C.primary },
  waitingCard: { marginBottom: 16, gap: 8 },
  shareCardBtn: {
    backgroundColor: C.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  shareCardBtnText: { color: '#000', fontWeight: '800', fontFamily: F.disp, fontSize: 15 },

  trashGrid: { padding: 16, gap: 8 },
  trashBtn: { backgroundColor: C.card, borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12 },
  trashBtnText: { fontSize: 14, color: C.text, fontWeight: '600', fontFamily: F.medium },
  messageList: { paddingHorizontal: 16, paddingBottom: 40 },
  messageRow: { backgroundColor: C.cardAlt, borderRadius: 10, padding: 12, marginBottom: 6 },
  messageSender: { fontSize: 11, color: C.primary, fontWeight: '700', fontFamily: F.bold, marginBottom: 2 },
  messageText: { fontSize: 14, color: C.text },
  emptyBanter: { alignItems: 'center', paddingTop: 32 },
  emptyBanterText: { fontSize: 14, color: C.muted, textAlign: 'center' },

  shareRankBtn: {
    marginTop: 8,
    backgroundColor: 'rgba(249,115,22,0.15)',
    borderWidth: 1, borderColor: 'rgba(249,115,22,0.4)',
    borderRadius: 10, paddingVertical: 10,
    alignItems: 'center',
  },
  shareRankBtnBusy: { opacity: 0.5 },
  shareRankBtnText: { color: C.primary, fontWeight: '700', fontFamily: F.bold, fontSize: 13 },

  offScreen: { position: 'absolute', top: -1000, left: -1000, opacity: 0 },
});
