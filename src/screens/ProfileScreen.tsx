import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  StatusBar, RefreshControl, Alert, Switch, Platform,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList, MainTabParamList } from '../navigation/RootNavigator';
import { supabase } from '../lib/supabase';
import { getInitials, formatPts, WORKOUT_SESSION_FILTER } from '../lib/utils';
import { useAuth } from '../hooks/useAuth';
import { useStreaks } from '../hooks/useStreaks';
import { useFitnessChallenges } from '../hooks/useFitnessChallenges';
import { useHealthSync } from '../hooks/useHealthSync';
import { useAchievements } from '../hooks/useAchievements';
import { usePremium } from '../hooks/usePremium';
import { useLeague } from '../hooks/useLeague';
import UpgradeModal from '../components/UpgradeModal';
import { ACHIEVEMENT_META, LEAGUE_TIER_META } from '../types/database';
import { scheduleStreakReminder, cancelStreakReminders, streakReminderPreferenceKey } from '../lib/streakNotification';
import { format, subWeeks } from 'date-fns';
import { startOfLocalWeek, toLocalDate } from '../lib/dateUtils';
import { promptStreakFreeze } from '../lib/streakFreeze';
import { WeeklyActivity, PREVIOUS_ACTIVITY_WEEKS } from '../components/WeeklyActivity';
import { C, F, a } from '../theme';


type ActivityHistory = { userId: string; today: string; counts: Map<string, number> | null };

type ProfileNavProp = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList, 'Profile'>,
  NativeStackNavigationProp<RootStackParamList>
>;

export default function ProfileScreen() {
  const { profile, refreshProfile, signOut } = useAuth();
  const navigation = useNavigation<ProfileNavProp>();
  const { streak, freezeCredits, frozenToday, freezeOffer, freezeStreak, refreshStreak } = useStreaks(profile?.id ?? '', {
    loadOnMount: false, withFreezeOffers: true,
  });
  const { myChallenges } = useFitnessChallenges(profile?.id ?? '');
  const { connections, syncing, syncNow, lastSynced } = useHealthSync(profile?.id ?? '');
  const { achievements } = useAchievements(profile?.id ?? '');
  const {
    isPro, hasPaidPro, isAlphaPro, alphaFreezeAvailable, refreshAlpha, billingAvailable, offering, purchase, restore,
  } = usePremium(profile?.id ?? '');
  const availableFreezes = (hasPaidPro ? freezeCredits : 0) + (alphaFreezeAvailable ? 1 : 0);
  const { myTier } = useLeague(profile?.id ?? '');

  const [upgradeVisible, setUpgradeVisible] = useState(false);
  const [totalWorkouts, setTotalWorkouts] = useState(0);

  const [refreshing, setRefreshing] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [activity, setActivity] = useState<ActivityHistory | null>(null);
  const activityRequest = useRef(0);
  const [streakReminder, setStreakReminder] = useState(true);
  const [blockedUsers, setBlockedUsers] = useState<{ id: string; label: string }[] | null>(null);

  const fetchStats = useCallback(async () => {
    if (!profile?.id) return;
    const { count } = await supabase
      .from('workout_posts')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', profile.id)
      .is('parent_workout_id', null)
      .or(WORKOUT_SESSION_FILTER);
    if (count !== null) setTotalWorkouts(count);
  }, [profile?.id]);

  const fetchActivity = useCallback(async () => {
    if (!profile?.id) return;
    const request = ++activityRequest.current;
    const now = new Date();
    const today = toLocalDate(now);
    const since = toLocalDate(subWeeks(startOfLocalWeek(now), PREVIOUS_ACTIVITY_WEEKS));
    const counts = new Map<string, number>();
    const pageSize = 500;
    try {
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase.from('workout_posts')
          .select('workout_date').eq('user_id', profile.id)
          .is('parent_workout_id', null).or(WORKOUT_SESSION_FILTER)
          .gte('workout_date', since).lte('workout_date', today)
          .order('workout_date').order('id').range(offset, offset + pageSize - 1);
        if (request !== activityRequest.current) return;
        if (error || !data) throw error ?? new Error('Missing activity history');
        for (const { workout_date } of data) counts.set(workout_date, (counts.get(workout_date) ?? 0) + 1);
        if (data.length < pageSize) break;
      }
      setActivity({ userId: profile.id, today, counts });
    } catch {
      if (request === activityRequest.current) setActivity({ userId: profile.id, today, counts: null });
    }
  }, [profile?.id]);

  async function loadNotifPrefs() {
    if (!profile?.id) return;
    const stored = await AsyncStorage.getItem(streakReminderPreferenceKey(profile.id));
    if (stored) {
      try { setStreakReminder(JSON.parse(stored)?.streakReminder !== false); } catch {}
    }
  }

  async function toggleStreakReminder(enabled: boolean) {
    if (!profile) return;
    try {
      await AsyncStorage.setItem(streakReminderPreferenceKey(profile.id), JSON.stringify({ streakReminder: enabled }));
    } catch {
      Alert.alert('Could not save settings', 'Please try again.');
      return;
    }
    setStreakReminder(enabled);
    if (!enabled) {
      await cancelStreakReminders();
      return;
    }
    await scheduleStreakReminder(
      profile.id,
      streak?.current_streak ?? 0,
      streak?.last_active_date,
      profile.full_name?.split(' ')[0] ?? profile.username,
    );
  }

  useFocusEffect(useCallback(() => {
    void fetchStats();
    void fetchActivity();
    void refreshStreak().catch(() => {});
  }, [fetchStats, fetchActivity, refreshStreak]));
  useEffect(() => { void loadNotifPrefs(); }, [profile?.id]);

  async function onRefresh() {
    setRefreshing(true);
    try {
      await Promise.all([fetchStats(), fetchActivity(), refreshProfile(), refreshStreak()]);
    } finally {
      setRefreshing(false);
    }
  }

  function handleSignOut() {
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: signOut },
    ]);
  }

  async function loadBlockedUsers() {
    if (!profile) return;
    const { data, error } = await supabase.from('user_blocks')
      .select('blocked_id, account:profiles!user_blocks_blocked_id_fkey(username, full_name)')
      .eq('user_id', profile.id);
    if (error) {
      Alert.alert('Could not load blocked users', 'Please try again.');
      return;
    }
    const rows = data as unknown as { blocked_id: string; account: { username: string; full_name: string | null } | null }[];
    setBlockedUsers(rows.map(row => ({
      id: row.blocked_id,
      label: row.account?.full_name || row.account?.username || 'Blocked user',
    })));
  }

  async function unblockUser(blockedId: string) {
    if (!profile) return;
    const { error } = await supabase.from('user_blocks').delete().eq('user_id', profile.id).eq('blocked_id', blockedId);
    if (error) {
      Alert.alert('Could not unblock user', 'Please try again.');
      return;
    }
    setBlockedUsers(users => users?.filter(user => user.id !== blockedId) ?? null);
  }

  function confirmAccountDeletion() {
    if (deletingAccount || !profile) return;
    Alert.alert(
      'Permanently delete your account?',
      'Your profile, workouts and uploaded media will be removed. Manage any active subscription separately in your app store.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete account', style: 'destructive', onPress: async () => {
          setDeletingAccount(true);
          try {
            const { data, error } = await supabase.functions.invoke('delete-account', { body: { confirm: 'DELETE' } });
            if (error || data?.deleted !== true) {
              Alert.alert('Could not confirm account deletion', 'Reconnect and try again.');
              return;
            }
            await AsyncStorage.multiRemove([
              streakReminderPreferenceKey(profile.id),
              `health_connect_last_sync:${profile.id}`,
            ]).catch(() => {});
            await signOut();
          } catch {
            Alert.alert('Could not confirm account deletion', 'Reconnect and try again.');
          } finally {
            setDeletingAccount(false);
          }
        } },
      ],
    );
  }

  async function handleSyncNow() {
    const count = await syncNow();
    if (count === null) {
      Alert.alert('Could not sync', 'Check your device permissions and connection, then try again.');
      return;
    }
    Alert.alert('Sync complete', 'Your latest activity is up to date.');
  }

  const connectedSources = connections.filter(c => c.is_active);
  const initials = getInitials(profile?.full_name ?? profile?.username);

  const tierMeta = LEAGUE_TIER_META[myTier] ?? LEAGUE_TIER_META.bronze;

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />

      <View style={s.header}>
        <Text style={s.title} accessibilityRole="header">Profile</Text>
        {(isAlphaPro || !isPro) && <TouchableOpacity style={s.upgradeBtn} accessibilityRole="button" onPress={() => setUpgradeVisible(true)}>
          <Text style={s.upgradeBtnText}>{isAlphaPro ? 'Pro is included during Alpha' : billingAvailable === false ? 'About Pro' : 'Upgrade to Pro'}</Text>
        </TouchableOpacity>}
      </View>

      <ScrollView
        contentContainerStyle={s.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} />}
      >
        <View style={s.identitySection}>
          <View style={s.avatar}><Text style={s.avatarText}>{initials}</Text></View>
          <View style={s.identityText}>
          <Text style={s.fullName}>{profile?.full_name ?? profile?.username}</Text>
          <Text style={s.username}>@{profile?.username}</Text>
          <View style={s.tagRow}>
            <View style={s.tierBadge}>
              <Text style={s.tierBadgeText}>{tierMeta.label} League</Text>
            </View>
            {isPro && (
              <View style={s.proBadge}>
                <Text style={s.proBadgeText}>⚡ PRO</Text>
              </View>
            )}
          </View>
          </View>
        </View>

        <UpgradeModal
          visible={upgradeVisible}
          onClose={() => setUpgradeVisible(false)}
          offering={offering}
          isAlphaPro={isAlphaPro}
          billingAvailable={billingAvailable}
          onPurchase={purchase}
          onRestore={restore}
        />

        <View style={s.statsGrid}>
          {[
            { label: 'Total points', value: (profile?.total_points ?? 0).toLocaleString('en-US') },
            { label: 'Workouts logged', value: totalWorkouts },
            { label: 'Challenges joined', value: myChallenges.length },
          ].map(({ label, value }) => (
            <View key={label} style={s.statCard}>
              <Text style={s.statValue}>{value}</Text>
              {/* Two lines break between words; the cap keeps "Challenges" (about 89 dp) within a 99 dp third of a 360 dp phone */}
              <Text style={s.statLabel} numberOfLines={2} adjustsFontSizeToFit maxFontSizeMultiplier={1.5}>{label}</Text>
            </View>
          ))}
        </View>

        <Text style={s.sectionLabel}>Activity</Text>
        {activity && activity.userId === profile?.id
          ? activity.counts
            ? <WeeklyActivity counts={activity.counts} today={activity.today} />
            : <TouchableOpacity accessibilityRole="button" style={s.activityMessage} onPress={fetchActivity}>
                <Text style={s.statLabel}>Couldn’t load activity. Tap to retry.</Text>
              </TouchableOpacity>
          : <Text style={[s.statLabel, s.activityMessage]}>Loading activity…</Text>}

        {streak && (streak.current_streak > 0 || freezeOffer?.kind === 'recover') && (
          <>
            <Text style={s.sectionLabel}>Streak</Text>
            <View style={s.streakCard}>
              <View style={s.streakRow}>
                <View style={s.streakItem}>
                  <Text style={[s.streakNum, !streak.current_streak && s.streakNumZero]}>{streak.current_streak}</Text>
                  <Text style={s.streakLabel}>🔥 Current streak</Text>
                </View>
                <View style={s.streakDivider} />
                <View style={s.streakItem}>
                  <Text style={s.streakNum}>{streak.longest_streak}</Text>
                  <Text style={s.streakLabel}>⚡ Best streak</Text>
                </View>
              </View>
              {freezeOffer ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  style={s.freezeBtn}
                  onPress={() => promptStreakFreeze(freezeOffer, async () => {
                    const success = await freezeStreak(freezeOffer);
                    if (success && isAlphaPro) void refreshAlpha().catch(() => {});
                    return success;
                  })}
                >
                  <Text style={s.freezeBtnText}>{freezeOffer.kind === 'recover'
                    ? 'Restore your streak' : `Protect today (${freezeOffer.credits} left)`}</Text>
                </TouchableOpacity>
              ) : isPro ? (
                <View style={[s.freezeBtn, s.freezeBtnUsed]}>
                  <Text style={s.freezeBtnText}>{frozenToday ? 'Protected today'
                    : `${availableFreezes} ${availableFreezes === 1 ? 'freeze' : 'freezes'} available`}</Text>
                </View>
              ) : (
                <TouchableOpacity style={s.freezeBtn} onPress={() => setUpgradeVisible(true)}>
                  <Text style={s.freezeBtnText}>{billingAvailable === false ? '⚡ About streak protection' : '⚡ Upgrade for streak freeze'}</Text>
                </TouchableOpacity>
              )}
            </View>
          </>
        )}

        <View style={s.sectionHeader}>
          <Text style={s.sectionLabel}>Auto-sync</Text>
          <TouchableOpacity style={s.manageLink} accessibilityRole="button" onPress={() => navigation.navigate('ConnectDevices')}>
            <Text style={s.editLink}>Manage →</Text>
          </TouchableOpacity>
        </View>

        {connectedSources.length > 0 ? (
          <View style={{ marginBottom: 24 }}>
            <View style={s.syncCard}>
              <View style={s.syncLeft}>
                <View style={s.syncDot} />
                <View>
                  <Text style={s.syncTitle}>
                    {connectedSources.length} source{connectedSources.length !== 1 ? 's' : ''} connected
                  </Text>
                  <Text style={s.syncSub}>
                    Last synced: {lastSynced ? format(lastSynced, 'MMM d, HH:mm') : 'No successful sync yet'}
                  </Text>
                </View>
              </View>
              <TouchableOpacity onPress={handleSyncNow} disabled={syncing} style={s.syncNowBtn}>
                <Text style={s.syncNowText}>{syncing ? '...' : 'Sync'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <TouchableOpacity style={[s.connectBanner, { marginBottom: 24 }]} onPress={() => navigation.navigate('ConnectDevices')}>
            <Text style={s.connectBannerEmoji}>⚡</Text>
            <View style={{ flex: 1 }}>
              <Text style={s.connectBannerTitle}>Connect your health apps</Text>
              <Text style={s.connectBannerSub}>Import workouts and steps from your connected health app.</Text>
            </View>
            <Text style={s.connectBannerArrow}>→</Text>
          </TouchableOpacity>
        )}

        {myChallenges.length > 0 && (
          <>
            <Text style={s.sectionLabel}>Recent challenges</Text>
            {myChallenges.slice(0, 5).map(c => (
              <TouchableOpacity key={c.id} style={s.challengeRow} accessibilityRole="button" onPress={() => navigation.navigate('ChallengeDetail', { challengeId: c.id, challengeName: c.name })}>
                <View style={{ flex: 1 }}>
                  <Text style={s.challengeName} numberOfLines={1}>{c.name}</Text>
                  <Text style={s.challengeMeta}>
                    {c.status === 'active' ? 'Active' : c.status === 'upcoming' ? 'Upcoming' : 'Completed'}
                    {c.my_rank != null ? ` · #${c.my_rank}` : ''}
                  </Text>
                </View>
                <Text style={[s.challengeScore, !c.my_score && s.challengeScoreZero]}>{formatPts(c.my_score)}</Text>
              </TouchableOpacity>
            ))}
            <View style={{ marginBottom: 24 }} />
          </>
        )}

        {achievements.length > 0 && (
          <>
            <Text style={s.sectionLabel}>Achievements</Text>
            <View style={s.achievementsGrid}>
              {achievements.map(a => {
                const meta = ACHIEVEMENT_META[a.achievement];
                if (!meta) return null;
                return (
                  <View key={a.id} style={s.achievementCard}>
                    <Text style={s.achievementIcon}>{meta.icon}</Text>
                    <Text style={s.achievementTitle}>{meta.title}</Text>
                    <Text style={s.achievementDesc}>{meta.desc}</Text>
                  </View>
                );
              })}
            </View>
          </>
        )}

        <Text style={s.sectionLabel}>Notifications</Text>
        <View style={s.notifCard}>
          <View style={s.notifRow}>
            <View style={s.notifIconBox}>
              <Text style={{ fontSize: 18 }}>🔥</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.notifLabel}>Streak reminder</Text>
              <Text style={s.notifDesc}>Daily reminder to keep your streak</Text>
            </View>
            <Switch
              value={streakReminder}
              onValueChange={toggleStreakReminder}
              trackColor={{ false: C.border, true: C.primary + '99' }}
              thumbColor={streakReminder ? C.primary : C.muted}
              accessibilityLabel="Streak reminder"
              style={Platform.OS === 'android' && { minHeight: 48 }}
            />
          </View>
        </View>

        <Text style={s.sectionLabel}>Account and privacy</Text>
        <TouchableOpacity style={s.notifRow} onPress={loadBlockedUsers} accessibilityRole="button">
          <Text style={s.notifLabel}>Blocked users</Text>
        </TouchableOpacity>
        {blockedUsers?.length === 0 && <Text style={s.notifDesc}>You have no blocked users.</Text>}
        {blockedUsers?.map(user => (
          <View key={user.id} style={s.notifRow}>
            <Text style={[s.notifLabel, { flex: 1 }]}>{user.label}</Text>
            <TouchableOpacity onPress={() => void unblockUser(user.id)} accessibilityRole="button" accessibilityLabel={`Unblock ${user.label}`}>
              <Text style={s.editLink}>Unblock</Text>
            </TouchableOpacity>
          </View>
        ))}
        <TouchableOpacity style={s.notifRow} accessibilityRole="button" onPress={handleSignOut}>
          <Text style={s.notifLabel}>Sign out</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.signOutBtn} onPress={confirmAccountDeletion} disabled={deletingAccount} accessibilityRole="button">
          <Text style={s.signOutBtnText}>{deletingAccount ? 'Deleting account…' : 'Delete account'}</Text>
        </TouchableOpacity>

        <View style={s.legalRow}>
          <TouchableOpacity accessibilityRole="link" style={s.legalAction} onPress={() => navigation.navigate('Legal', { document: 'privacy' })}>
            <Text style={s.legalLink}>Privacy Policy</Text>
          </TouchableOpacity>
          <Text style={s.legalDot}>·</Text>
          <TouchableOpacity accessibilityRole="link" style={s.legalAction} onPress={() => navigation.navigate('Legal', { document: 'terms' })}>
            <Text style={s.legalLink}>Terms of Service</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  activityMessage: { minHeight: 44, marginBottom: 24, justifyContent: 'center' },
  container: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16 },
  title: { fontSize: 24, fontWeight: '800', fontFamily: F.disp, color: C.text, letterSpacing: -0.5 },
  scroll: { paddingHorizontal: 20, paddingBottom: 24 },

  identitySection: { flexDirection: 'row', alignItems: 'center', paddingVertical: 18, gap: 16 },
  identityText: { flex: 1, gap: 3 },
  avatar: { width: 66, height: 66, borderRadius: 33, backgroundColor: C.primary + '20', borderWidth: 2, borderColor: C.primary + '40', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 23, fontWeight: '900', fontFamily: F.disp, color: C.primary },
  fullName: { fontSize: 26, fontWeight: '700', fontFamily: F.bold, color: C.text, letterSpacing: -0.3 },
  username: { fontSize: 14, fontWeight: '500', fontFamily: F.medium, color: C.muted },
  tagRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  tierBadge: { borderWidth: 1, borderColor: C.borderAlt, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 4 },
  tierBadgeText: { fontSize: 11, fontWeight: '700', fontFamily: F.bold, color: C.text2, letterSpacing: 0.5 },
  proBadge: { backgroundColor: C.primary + '20', borderWidth: 1, borderColor: C.primary + '40', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 4 },
  proBadgeText: { fontSize: 11, fontWeight: '800', fontFamily: F.disp, color: C.primary, letterSpacing: 1 },
  upgradeBtn: { minHeight: 44, flexShrink: 1, justifyContent: 'center', paddingHorizontal: 8 },
  upgradeBtnText: { fontSize: 12, fontWeight: '700', fontFamily: F.bold, color: C.primary },
  sectionLabel: { fontSize: 11, fontWeight: '700', fontFamily: F.bold, color: C.muted, letterSpacing: 1.4, textTransform: 'uppercase', marginBottom: 11 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  manageLink: { minHeight: 48, justifyContent: 'center' },
  editLink: { color: C.primary, fontSize: 13, fontWeight: '700', fontFamily: F.bold },

  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 4, marginBottom: 22, borderTopWidth: 1, borderBottomWidth: 1, borderColor: C.border },
  statCard: { flexBasis: '33.33%', paddingVertical: 9, paddingHorizontal: 4 },
  statValue: { fontSize: 24, fontWeight: '900', fontFamily: F.disp, color: C.text, letterSpacing: -0.5 },
  statLabel: { fontSize: 11, color: C.muted, fontWeight: '600', fontFamily: F.medium, marginTop: 2 },

  streakCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 16, padding: 16, marginBottom: 24, gap: 12 },
  streakRow: { flexDirection: 'row' },
  streakItem: { flex: 1, alignItems: 'center', gap: 4 },
  streakNum: { fontSize: 32, fontWeight: '900', fontFamily: F.disp, color: C.primary },
  streakNumZero: { color: C.muted },
  streakLabel: { fontSize: 12, color: C.muted, fontWeight: '600', fontFamily: F.medium },
  streakDivider: { width: 1, backgroundColor: C.border, marginHorizontal: 16 },
  freezeBtn: { backgroundColor: a(C.primary, 0.07), borderWidth: StyleSheet.hairlineWidth, borderColor: a(C.primary, 0.28), borderRadius: 12, minHeight: 44, justifyContent: 'center', paddingVertical: 10, alignItems: 'center' },
  freezeBtnUsed: { backgroundColor: 'transparent', borderColor: C.border },
  freezeBtnText: { fontSize: 14, fontWeight: '700', fontFamily: F.bold, color: C.primarySoft },

  syncCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.success + '10', borderWidth: 1, borderColor: C.success + '30', borderRadius: 12, padding: 14, marginBottom: 8, gap: 10 },
  syncLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  syncDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.success },
  syncTitle: { fontSize: 13, fontWeight: '700', fontFamily: F.bold, color: C.success },
  syncSub: { fontSize: 11, color: C.muted, marginTop: 1 },
  syncNowBtn: { backgroundColor: C.primary, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  syncNowText: { color: '#000', fontWeight: '800', fontFamily: F.disp, fontSize: 12 },
  connectBanner: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.primary + '12', borderWidth: 1, borderColor: C.primary + '30', borderRadius: 12, padding: 14 },
  connectBannerEmoji: { fontSize: 24 },
  connectBannerTitle: { fontSize: 14, fontWeight: '700', fontFamily: F.bold, color: C.text },
  connectBannerSub: { fontSize: 12, color: C.muted, marginTop: 2 },
  connectBannerArrow: { fontSize: 18, color: C.primary, fontWeight: '700' },

  challengeRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 14, marginBottom: 6, gap: 12 },
  challengeName: { fontSize: 14, fontWeight: '700', fontFamily: F.bold, color: C.text, marginBottom: 2 },
  challengeMeta: { fontSize: 12, color: C.muted },
  challengeScore: { fontSize: 16, fontWeight: '800', fontFamily: F.disp, color: C.primary },
  challengeScoreZero: { color: C.muted },

  achievementsGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8, marginBottom: 24 },
  achievementCard: { width: '48.5%', backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 14, padding: 14, alignItems: 'center', gap: 4 },
  achievementIcon: { fontSize: 28 },
  achievementTitle: { fontSize: 13, fontWeight: '800', fontFamily: F.disp, color: C.text, textAlign: 'center' },
  achievementDesc: { fontSize: 11, color: C.muted, textAlign: 'center', lineHeight: 15 },

  notifCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 16, marginBottom: 16, overflow: 'hidden' },
  notifRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  notifIconBox: { width: 36, height: 36, borderRadius: 10, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' },
  notifLabel: { fontSize: 14, fontWeight: '700', fontFamily: F.bold, color: C.text, marginBottom: 2 },
  notifDesc: { fontSize: 12, color: C.muted },

  signOutBtn: { borderWidth: 1, borderColor: C.error + '40', borderRadius: 14, paddingVertical: 14, alignItems: 'center', marginTop: 20 },
  signOutBtnText: { color: C.error, fontSize: 15, fontWeight: '700', fontFamily: F.bold },
  legalRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, marginTop: 16, marginBottom: 8 },
  legalAction: { minHeight: 44, justifyContent: 'center' },
  legalLink: { color: C.muted, fontSize: 11, fontWeight: '600', fontFamily: F.medium },
  legalDot: { color: C.muted, fontSize: 11 },
});
