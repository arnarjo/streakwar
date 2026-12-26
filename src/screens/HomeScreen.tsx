import React, { useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, FlatList, RefreshControl,
  TouchableOpacity, StatusBar, Share, Platform, DeviceEventEmitter, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { format, subDays } from 'date-fns';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList, MainTabParamList } from '../navigation/RootNavigator';

type HomeNavProp = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList, 'Home'>,
  NativeStackNavigationProp<RootStackParamList>
>;
import { useAuth } from '../hooks/useAuth';
import { useWorkoutFeed } from '../hooks/useWorkoutFeed';
import { useCooperativeProgress } from '../hooks/useCooperativeProgress';
import { CooperativeGoalCard } from '../components/CooperativeGoalCard';
import { HomeWelcome } from '../components/HomeWelcome';
import { DailyStreakGoal } from '../components/DailyStreakGoal';
import { useDailyStreakProgress } from '../hooks/useDailyStreakProgress';
import { dailyGoalReason, NATIVE_ACTIVITY_SYNCED } from '../lib/dailyStreak';
import { HomeHealthConnect } from '../components/HomeHealthConnect';
import { SyncedWorkoutDay } from '../components/SyncedWorkoutDay';
import { useStreaks } from '../hooks/useStreaks';
import { usePremium } from '../hooks/usePremium';
import { useFitnessChallenges } from '../hooks/useFitnessChallenges';
import { useLeaderboard } from '../hooks/useLeaderboard';
import { useLeague } from '../hooks/useLeague';
import { LEAGUE_TIER_META } from '../types/database';
import type { WorkoutPost, LeagueTier } from '../types/database';
import WorkoutPostCard from '../components/WorkoutPostCard';
import UpgradeModal from '../components/UpgradeModal';
import ChallengeCard from '../components/ChallengeCard';
import StreakMilestoneCard from '../components/StreakMilestoneCard';
import type { MilestoneItem } from '../components/StreakMilestoneCard';
import { WorkoutPostSkeleton } from '../components/SkeletonPulse';
import { supabase } from '../lib/supabase';
import { formatChallengeInvite, getInitials } from '../lib/utils';
import { leagueWeek, toLocalDate } from '../lib/dateUtils';
import { promptStreakFreeze } from '../lib/streakFreeze';
import { C, F } from '../theme';

const ACTIVITY_PAGE_SIZE = 5;
const DAY_MS = 86_400_000;
const RESTART_DAYS = 7;

export default function HomeScreen() {
  const { profile, refreshProfile } = useAuth();
  const navigation = useNavigation<HomeNavProp>();
  const social = useWorkoutFeed(profile?.id ?? '');
  const { feed, loading, feedError, fetchFeed } = social;
  const [dayHistory, setDayHistory] = React.useState<string[]>([]);
  const synced = useWorkoutFeed(profile?.id ?? '', { syncedThrough: dayHistory[dayHistory.length - 1] ?? null });
  const fetchSynced = synced.fetchFeed;
  const earlierDay = synced.earlierDay;
  const { myChallenges, refresh: refreshChallenges, createCooperativeChallenge } = useFitnessChallenges(profile?.id ?? '');
  const { streak, frozenToday, freezeOffer, freezeStreak, refreshStreak } = useStreaks(profile?.id ?? '', {
    loadOnMount: false, withFreezeOffers: true,
  });
  const { today, activity, error: progressError, refresh: refreshProgress } = useDailyStreakProgress(profile?.id ?? '', refreshStreak);
  const { isPro, isAlphaPro, billingAvailable, offering, purchase, restore, FREE_MAX_CHALLENGES } = usePremium(profile?.id ?? '');
  const [upgradeFor, setUpgradeFor] = React.useState<'pro' | 'hosting' | null>(null);
  const shownRecovery = React.useRef<string | null>(null);
  const openFreeze = useCallback(() => {
    if (freezeOffer) promptStreakFreeze(freezeOffer, () => freezeStreak(freezeOffer));
  }, [freezeOffer, freezeStreak]);
  useFocusEffect(useCallback(() => {
    if (freezeOffer?.kind !== 'recover' || !profile?.id) return;
    const recovery = `${profile.id}:${freezeOffer.firstDate}`;
    if (shownRecovery.current === recovery) return;
    shownRecovery.current = recovery;
    openFreeze();
  }, [freezeOffer, openFreeze, profile?.id]));
  const { rival, rivalDiff, fetchWeekly } = useLeaderboard(profile?.id ?? '');
  const { myTier, myRank, members: leagueMembers } = useLeague(profile?.id ?? '');
  const tierMeta = LEAGUE_TIER_META[myTier as LeagueTier];
  const now = new Date();
  const daysLeft = leagueWeek(now).daysLeft;
  const firstName = profile?.full_name?.trim().split(/\s+/)[0] || profile?.username;
  const hours = now.getHours();
  const greeting = hours < 12 ? 'Good morning' : hours < 18 ? 'Good afternoon' : 'Good evening';
  const [milestones, setMilestones] = React.useState<MilestoneItem[]>([]);
  const [visibleActivity, setVisibleActivity] = React.useState(ACTIVITY_PAGE_SIZE);
  const [showHistory, setShowHistory] = React.useState(false);
  const historyOnly = !!feed.length && Date.parse(feed[0].posted_at) < subDays(now, 30).getTime();
  const historyHidden = historyOnly && !showHistory;

  const fetchMilestones = useCallback(async () => {
    if (!profile?.id) return;
    const { data: parts } = await supabase
      .from('challenge_participants')
      .select('challenge_id')
      .eq('user_id', profile.id);
    if (!parts) return;
    if (parts.length === 0) {
      setMilestones(current => current.length ? [] : current);
      return;
    }

    const { data } = await supabase
      .from('streak_milestones')
      .select('*, profile:profiles!inner(id, username, full_name, memberships:challenge_participants!inner())')
      .in('profile.memberships.challenge_id', parts.map(p => p.challenge_id))
      .neq('user_id', profile.id)
      .gte('achieved_at', new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString())
      .order('achieved_at', { ascending: false })
      .limit(5);

    if (!data) return;
    if (!data.length) {
      setMilestones(current => current.length ? [] : current);
      return;
    }

    const milestoneIds = data.map((m: any) => m.id);
    const { data: allReactions } = await supabase
      .from('milestone_reactions')
      .select('milestone_id, reaction, user_id')
      .in('milestone_id', milestoneIds);

    const reactionsByMilestone = new Map<string, { counts: Record<string, number>; myReaction: string | null }>();
    for (const r of allReactions ?? []) {
      if (!reactionsByMilestone.has(r.milestone_id)) {
        reactionsByMilestone.set(r.milestone_id, { counts: {}, myReaction: null });
      }
      const entry = reactionsByMilestone.get(r.milestone_id)!;
      entry.counts[r.reaction] = (entry.counts[r.reaction] ?? 0) + 1;
      if (r.user_id === profile.id) entry.myReaction = r.reaction;
    }

    setMilestones(data.map((m: any) => {
      const r = reactionsByMilestone.get(m.id);
      return { ...m, reaction_counts: r?.counts ?? {}, my_reaction: r?.myReaction ?? null };
    }));
  }, [profile?.id]);

  const handleShare = useCallback(async () => {
    await Share.share({
      message:
        `🔥 ${streak?.current_streak ?? 0}-day streak on StreakWar!\n` +
        `⭐ ${(profile?.total_points ?? 0).toLocaleString()} total points\n` +
        `\nCan you beat me? Download StreakWar 💪`,
    });
  }, [streak, profile]);

  useEffect(() => {
    fetchWeekly();
    fetchMilestones();
  }, [fetchMilestones, fetchWeekly]);

  useEffect(() => {
    setDayHistory(current => current.length ? [] : current);
    setVisibleActivity(ACTIVITY_PAGE_SIZE);
    setShowHistory(false);
  }, [profile?.id]);
  useFocusEffect(useCallback(() => { void fetchFeed(); }, [fetchFeed]));
  useFocusEffect(useCallback(() => {
    void fetchSynced();
    const listener = DeviceEventEmitter.addListener(NATIVE_ACTIVITY_SYNCED, (owner: string) => {
      if (owner === profile?.id) void fetchSynced();
    });
    return () => listener.remove();
  }, [fetchSynced, profile?.id]));

  const yesterday = toLocalDate(subDays(now, 1));
  const walkingKmYesterday = synced.feed.reduce((km, post) =>
    km + (post.workout_date === yesterday && post.activity_type === 'walk' ? post.distance_km ?? 0 : 0), 0);
  const cooperative = myChallenges.find(c =>
    !!c.cooperative_goal_days && c.status !== 'completed' && c.start_date <= today && today <= c.end_date
  );
  const cooperativeGoal = cooperative?.cooperative_goal_days;
  // The latest Together week stays on Home after it ends, so the pair can start another one.
  const latestTeam = myChallenges.filter(c => !!c.cooperative_goal_days).sort((a, b) => b.end_date.localeCompare(a.end_date))[0];
  const ended = !cooperative && latestTeam?.participant_count === 2 && latestTeam.end_date < today
    && latestTeam.end_date >= toLocalDate(subDays(now, RESTART_DAYS)) ? latestTeam : undefined;
  const shownTeam = cooperative ?? ended;
  const goalProgress = useCooperativeProgress(shownTeam?.id, profile?.id, today);
  const refreshGoal = goalProgress.refresh;
  const team = cooperative && cooperativeGoal ? {
    checkedInToday: goalProgress.checkedInToday === true,
    personalGoalComplete: (goalProgress.players?.find(player => player.user_id === profile?.id)?.active_days ?? 0) >= cooperativeGoal,
    onLog: () => navigation.navigate('LogWorkout', {
      challengeId: cooperative.id, challengeName: cooperative.name, cooperativeGoal,
      challengeDates: { start: cooperative.start_date, end: cooperative.end_date },
    }),
    onOpen: () => navigation.navigate('ChallengeDetail', { challengeId: cooperative.id, challengeName: cooperative.name }),
  } : undefined;

  const [startingWeek, setStartingWeek] = React.useState(false);
  const atHostLimit = !isPro && myChallenges.filter(c => c.created_by === profile?.id
    && (c.status === 'active' || c.status === 'upcoming') && c.end_date >= today).length >= FREE_MAX_CHALLENGES;
  async function startAnotherWeek(name: string) {
    if (startingWeek) return;
    setStartingWeek(true);
    let created: Awaited<ReturnType<typeof createCooperativeChallenge>>;
    try {
      created = await createCooperativeChallenge(name, toLocalDate(new Date()));
    } catch {
      Alert.alert('Creation unconfirmed', 'Check your challenges before trying again.');
      return;
    } finally {
      setStartingWeek(false);
    }
    if (created.error || !created.challenge?.invite_code) {
      Alert.alert('Could not start another week', created.error ?? 'No invite code was returned.');
      return;
    }
    await Share.share({ message: formatChallengeInvite(created.challenge.name, created.challenge.invite_code) });
  }
  // Both friends see this button. Asking about a code first keeps them from starting two separate weeks.
  function confirmAnotherWeek(name: string) {
    Alert.alert('Another week together?',
      'You’ll get a new invite code to send to your friend. If your friend already sent you a code, join with that one instead.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'I have a code', onPress: () => navigation.navigate('Challenges') },
        { text: 'Start new week', onPress: () => { if (atHostLimit) setUpgradeFor('hosting'); else void startAnotherWeek(name); } },
      ]);
  }

  const onRefresh = useCallback(async () => {
    await Promise.all([fetchFeed(), fetchSynced(), refreshChallenges(), fetchWeekly(), fetchMilestones(), refreshProfile(), refreshGoal(), refreshProgress()]);
  }, [fetchFeed, fetchSynced, refreshChallenges, fetchWeekly, fetchMilestones, refreshProfile, refreshGoal, refreshProgress]);

  const activeChallenges = myChallenges.filter(c => c.status === 'active' && c.id !== shownTeam?.id).slice(0, 3);
  const renderWorkout = (post: WorkoutPost, actions: typeof social) => (
    <WorkoutPostCard post={post} compact currentUserId={profile?.id}
      onReact={actions.toggleReaction} onFetchComments={actions.fetchComments} onAddComment={actions.addComment}
      onEdit={item => navigation.navigate('LogWorkout', { editWorkout: item })}
      onDelete={async id => {
        const result = await actions.deleteWorkout(id);
        void refreshProgress();
        return result;
      }} onBlock={actions.fetchFeed} />
  );

  const listHeader = (
    <>
      <HomeWelcome
        streak={streak}
        goalReason={dailyGoalReason(activity)}
        firstName={firstName}
        isNew={Date.now() - Date.parse(profile?.created_at ?? '') < DAY_MS}
        frozen={frozenToday}
        today={today}
        yesterday={yesterday}
        walkingKmYesterday={walkingKmYesterday}
        onLog={() => navigation.navigate('LogWorkout')}
        onWeek={() => navigation.navigate('WeeklyRecap', { week: 'current' })}
        onShare={handleShare}
        team={team}
      >
        <DailyStreakGoal activity={activity} secured={streak?.last_active_date === today}
          error={progressError} onRetry={refreshProgress}>
          {Platform.OS === 'android' && profile?.id && <HomeHealthConnect key={profile.id} userId={profile.id} />}
        </DailyStreakGoal>
        {freezeOffer && (
          <TouchableOpacity style={s.streakAction} onPress={openFreeze} accessibilityRole="button">
            <View style={s.streakActionCopy}>
              <Text style={s.streakActionTitle}>{freezeOffer.kind === 'recover' ? 'Restore your streak' : 'Protect today’s streak'}</Text>
              <Text style={s.streakActionCaption}>{freezeOffer.credits} {freezeOffer.credits === 1 ? 'freeze' : 'freezes'} available</Text>
            </View>
            <Text style={s.streakActionTitle} accessible={false}>›</Text>
          </TouchableOpacity>
        )}
        {!!shownTeam?.cooperative_goal_days && (
          <View style={s.teamGoal}>
            <CooperativeGoalCard
              name={shownTeam.name}
              players={goalProgress.players}
              error={goalProgress.error}
              userId={profile?.id ?? ''}
              goal={shownTeam.cooperative_goal_days}
              onRetry={goalProgress.refresh}
              onOpen={!team?.checkedInToday && !team?.personalGoalComplete
                ? () => navigation.navigate('ChallengeDetail', { challengeId: shownTeam.id, challengeName: shownTeam.name }) : undefined}
              onInvite={ended ? undefined : () => Share.share({ message: formatChallengeInvite(shownTeam.name, shownTeam.invite_code) })}
              onRestart={ended ? () => confirmAnotherWeek(ended.name) : undefined}
              restarting={startingWeek}
            />
          </View>
        )}
      </HomeWelcome>
      {!isPro && (
        <TouchableOpacity style={[s.streakAction, s.proAction]} onPress={() => setUpgradeFor('pro')} accessibilityRole="button">
          <View style={s.streakActionCopy}>
            <Text style={[s.streakActionTitle, s.proActionText]}>{billingAvailable ? 'Go Pro' : 'About Pro'}</Text>
            <Text style={[s.streakActionCaption, s.proActionText]}>Protect your streak and host bigger challenges</Text>
          </View>
          <Text style={s.streakActionTitle} accessible={false}>›</Text>
        </TouchableOpacity>
      )}
      {upgradeFor && (
        <UpgradeModal visible onClose={() => setUpgradeFor(null)} offering={offering}
          isAlphaPro={isAlphaPro} billingAvailable={billingAvailable} onPurchase={purchase} onRestore={restore}
          reason={upgradeFor === 'hosting' ? `You can host ${FREE_MAX_CHALLENGES} active or upcoming challenges on the free plan.` : undefined} />
      )}
      <View style={s.quickLinks}>
        <TouchableOpacity
          style={s.inlineAction}
          onPress={() => navigation.navigate('ConnectDevices')}
          accessibilityRole="button"
        >
          <Text style={s.devicesLabel}>Activity sources ›</Text>
        </TouchableOpacity>
        {!!profile?.total_points && (
          <TouchableOpacity
            style={s.inlineAction}
            onPress={() => navigation.navigate('Leaderboard')}
            accessibilityLabel={`View standings. ${profile.total_points.toLocaleString('en-US')} points`}
            accessibilityRole="button"
          >
            <Text style={s.rankPts}>{profile.total_points.toLocaleString('en-US')} pts ›</Text>
          </TouchableOpacity>
        )}
      </View>

      {activeChallenges.length > 0 && (
        <View style={s.section}>
          <View style={s.sectionHeader}>
            <Text style={s.sectionLabel} accessibilityRole="header">Active challenges</Text>
            <TouchableOpacity style={s.inlineAction} accessibilityRole="button" onPress={() => navigation.navigate('Challenges')}>
              <Text style={s.seeAll}>See all →</Text>
            </TouchableOpacity>
          </View>
          {activeChallenges.map(c => (
            <ChallengeCard
              key={c.id}
              challenge={c}
              compact
              onPress={() => navigation.navigate('ChallengeDetail', { challengeId: c.id, challengeName: c.name })}
            />
          ))}
        </View>
      )}

      {leagueMembers.length > 0 && myRank !== null && (
        <TouchableOpacity style={s.banner} accessibilityRole="button" onPress={() => navigation.navigate('Leaderboard')} activeOpacity={0.85}>
          <View style={[s.bannerIcon, { backgroundColor: (tierMeta?.color ?? C.bronze) + '18' }]}>
            <Text style={{ fontSize: 22 }}>{tierMeta?.emoji ?? '🥉'}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.bannerTitle}>#{myRank} in {tierMeta?.label} League</Text>
            <Text style={s.bannerSub}>{daysLeft} {daysLeft === 1 ? 'day' : 'days'} left · {leagueMembers.length} competitors</Text>
          </View>
          <Text style={s.chevron} accessible={false}>›</Text>
        </TouchableOpacity>
      )}

      {rival && (
        <TouchableOpacity style={s.banner} accessibilityRole="button" onPress={() => navigation.navigate('Leaderboard')} activeOpacity={0.85}>
          <View style={[s.bannerIcon, { backgroundColor: C.primary + '14' }]}>
            <Text style={{ fontSize: 22 }}>🎯</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.bannerTitle}>{rival.full_name ?? rival.username} is {rivalDiff} pts ahead</Text>
            <Text style={s.bannerSub}>Your rival this week · catch up</Text>
          </View>
          <Text style={s.chevron} accessible={false}>›</Text>
        </TouchableOpacity>
      )}

      {milestones.length > 0 && (
        <View style={s.section}>
          <Text style={s.sectionLabel}>Streak milestones</Text>
          {milestones.map(m => (
            <StreakMilestoneCard
              key={m.id}
              item={m}
              currentUserId={profile?.id ?? ''}
              onReact={async (emoji) => {
                const currentReaction = m.my_reaction ?? null;
                if (currentReaction === emoji) {
                  const { error } = await supabase
                    .from('milestone_reactions')
                    .delete()
                    .eq('milestone_id', m.id)
                    .eq('user_id', profile?.id ?? '');
                  if (error) throw error;
                } else {
                  const { error } = await supabase
                    .from('milestone_reactions')
                    .upsert(
                      { milestone_id: m.id, user_id: profile?.id ?? '', reaction: emoji },
                      { onConflict: 'milestone_id,user_id' },
                    );
                  if (error) throw error;
                }
              }}
            />
          ))}
        </View>
      )}

      <SyncedWorkoutDay key={profile?.id} posts={synced.feed}
        onEarlier={earlierDay ? () => setDayHistory(days => [...days, earlierDay]) : undefined}
        onNewer={dayHistory.length ? () => setDayHistory(days => days.slice(0, -1)) : undefined}
        renderWorkout={post => renderWorkout(post, synced)} />
      {!!synced.feedError && <TouchableOpacity accessibilityRole="button" style={s.inlineAction} onPress={fetchSynced}>
        <Text style={s.seeAll}>Couldn’t load synced activity. Try again</Text>
      </TouchableOpacity>}
      {dayHistory.length > 0 && !synced.loading && synced.feed.length === 0 && (
        <TouchableOpacity accessibilityRole="button" style={s.inlineAction} onPress={() => setDayHistory([])}>
          <Text style={s.seeAll}>Back to latest synced activity</Text>
        </TouchableOpacity>
      )}
      {historyOnly ? (
        <TouchableOpacity style={s.inlineAction} accessibilityRole="button" accessibilityState={{ expanded: showHistory }}
          onPress={() => setShowHistory(shown => !shown)}>
          <Text style={s.seeAll}>{showHistory ? 'Hide workout history' : 'View workout history'}</Text>
        </TouchableOpacity>
      ) : <Text style={s.activityHeading} accessibilityRole="header">Shared workouts</Text>}
    </>
  );

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />

      <FlatList
        data={historyHidden ? [] : feed.slice(0, visibleActivity)}
        keyExtractor={item => item.id}
        style={s.scroll}
        contentContainerStyle={s.list}
        overScrollMode="never"
        removeClippedSubviews={false}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={onRefresh} tintColor={C.primary} />}
        ListHeaderComponent={
          <>
            <View style={s.header}>
              <View style={s.headerCopy}>
                <Text style={s.date}>{format(now, 'EEEE, MMMM d')}</Text>
                <Text style={s.greeting} accessibilityRole="header">
                  {firstName ? `${greeting}, ` : greeting}
                  {!!firstName && <Text style={s.givenName}>{firstName}</Text>}
                </Text>
              </View>
              <TouchableOpacity style={s.headerAvatar} onPress={() => navigation.navigate('Profile')} accessibilityLabel="Go to Profile" accessibilityRole="button" activeOpacity={0.75}>
                <Text style={s.headerAvatarText}>{getInitials(profile?.full_name ?? profile?.username)}</Text>
              </TouchableOpacity>
            </View>
            {listHeader}
          </>
        }
        renderItem={({ item }) => renderWorkout(item, social)}
        ListFooterComponent={!historyHidden && feed.length > visibleActivity ? (
          <TouchableOpacity
            style={s.moreActivity}
            onPress={() => setVisibleActivity(count => count + ACTIVITY_PAGE_SIZE)}
            accessibilityRole="button"
          >
            <Text style={s.seeAll}>Show earlier activity ↓</Text>
          </TouchableOpacity>
        ) : null}
        ListEmptyComponent={
          historyHidden ? null : !loading ? (
            feedError ? (
              <View style={s.empty}>
                <Text style={s.emptyTitle}>Feed unavailable</Text>
                <Text style={s.emptyText}>{feedError}</Text>
              </View>
            ) : (
              <View style={s.empty}>
                <Text style={s.emptyTitle}>No shared workouts yet</Text>
                <Text style={s.emptyText}>
                  Workouts you and your groups log in StreakWar appear here.
                </Text>
                <TouchableOpacity style={s.emptyBtn} onPress={() => navigation.navigate('Challenges')}>
                  <Text style={s.emptyBtnText}>Discover challenges</Text>
                </TouchableOpacity>
              </View>
            )
          ) : (
            <WorkoutPostSkeleton />
          )
        }
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  scroll: { flex: 1, width: '100%', maxWidth: 620, alignSelf: 'center' },
  list: { paddingHorizontal: 18, paddingBottom: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, paddingBottom: 16 },
  headerCopy: { flex: 1, gap: 3 },
  teamGoal: { marginTop: 12 },
  date: { color: C.warmMuted, fontSize: 12, fontFamily: F.medium },
  greeting: { color: C.text, fontSize: 26, fontFamily: F.disp, letterSpacing: -0.65 },
  givenName: { color: C.text },
  headerAvatar: {
    width: 48, height: 48, borderRadius: 24, backgroundColor: C.primary + '1F', borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.primary + '50', alignItems: 'center', justifyContent: 'center',
  },
  headerAvatarText: { fontSize: 14, fontFamily: F.bold, color: C.primary },
  streakAction: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, marginTop: 10,
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12,
    backgroundColor: C.primary + '12', borderWidth: StyleSheet.hairlineWidth, borderColor: C.primary + '48',
  },
  proAction: { backgroundColor: C.card, borderColor: C.borderAlt },
  proActionText: { color: C.text2 },
  streakActionCopy: { flex: 1, gap: 2 },
  streakActionTitle: { color: C.primarySoft, fontFamily: F.bold, fontSize: 15 },
  streakActionCaption: { color: C.warmMuted, fontFamily: F.medium, fontSize: 12 },
  quickLinks: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginTop: 5, marginBottom: 10, paddingHorizontal: 2 },
  inlineAction: { justifyContent: 'center', minHeight: 48 },
  devicesLabel: { color: C.text2, fontFamily: F.bold, fontSize: 13 },
  rankPts: { fontSize: 13, fontFamily: F.bold, color: C.muted, fontVariant: ['tabular-nums'] },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border },
  bannerIcon: { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  bannerTitle: { fontSize: 14, fontWeight: '700', color: C.text },
  bannerSub: { fontSize: 12, color: C.text2, marginTop: 2 },
  chevron: { fontSize: 22, color: C.muted },
  section: { marginBottom: 8 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, marginTop: 4 },
  sectionLabel: { fontSize: 18, fontFamily: F.bold, color: C.text, letterSpacing: -0.25 },
  activityHeading: { fontSize: 20, color: C.text, fontFamily: F.disp, marginTop: 16, marginBottom: 5 },
  moreActivity: { minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingVertical: 6 },
  seeAll: { fontSize: 13, color: C.primary, fontWeight: '600' },
  empty: { alignItems: 'flex-start', paddingVertical: 10, gap: 6 },
  emptyTitle: { fontSize: 18, fontFamily: F.disp, color: C.text },
  emptyText: { fontSize: 14, color: C.text2, lineHeight: 20 },
  emptyBtn: { minHeight: 48, justifyContent: 'center', paddingVertical: 8 },
  emptyBtnText: { color: C.primary, fontFamily: F.bold, fontSize: 14 },
});
