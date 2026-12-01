import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, Share, StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { supabase } from '../lib/supabase';
import { calculatePoints, WORKOUT_SESSION_FILTER } from '../lib/utils';
import { startOfLocalWeek, toLocalDate } from '../lib/dateUtils';
import { addDays, format, parseISO, subDays } from 'date-fns';
import { useAuth } from '../hooks/useAuth';
import { useStreaks } from '../hooks/useStreaks';
import { useLeague } from '../hooks/useLeague';
import { LEAGUE_TIER_META } from '../types/database';
import { C, F } from '../theme';

export default function WeeklyRecapScreen() {
  const { profile } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'WeeklyRecap'>>();
  const requested = route.params?.week;
  const isCurrentWeek = requested === 'current';

  const today = new Date(Date.now());
  const currentMonday = startOfLocalWeek(today);
  const pastMonday = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? parseISO(requested) : null;
  const weekStartDate = isCurrentWeek ? currentMonday
    : pastMonday?.getDay() === 1 && pastMonday.getTime() < today.getTime() ? pastMonday : subDays(currentMonday, 7);
  const weekEndDate = isCurrentWeek ? today : addDays(weekStartDate, 6);
  const weekStart = toLocalDate(weekStartDate);
  const weekEnd = toLocalDate(weekEndDate);

  const { streak } = useStreaks(profile?.id ?? '');
  const { myTier, myRank, members } = useLeague(profile?.id ?? '');
  const tierMeta = LEAGUE_TIER_META[myTier];

  const [recap, setRecap] = useState<{ workoutCount: number; totalSteps: number; totalPts: number; prevWorkouts: number } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const userId = profile?.id;

  useEffect(() => {
    let active = true;
    setRecap(null);
    setError(false);
    if (!userId) return;
    async function load(id: string) {
      const previous = await supabase.from('workout_posts').select('id', { count: 'exact', head: true })
        .eq('user_id', id).is('parent_workout_id', null).neq('source', 'strava').or(WORKOUT_SESSION_FILTER)
        .gte('workout_date', toLocalDate(subDays(parseISO(weekStart), 7)))
        .lte('workout_date', toLocalDate(subDays(parseISO(weekEnd), 7)));
      if (previous.error || previous.count == null) throw new Error('Recap unavailable');
      const totals = { workoutCount: 0, totalSteps: 0, totalPts: 0, prevWorkouts: previous.count };
      const pageSize = 500;
      for (let offset = 0; active; offset += pageSize) {
        const { data, error } = await supabase.from('workout_posts').select('steps, duration_minutes, distance_km, external_activity_id')
          .eq('user_id', id).is('parent_workout_id', null).neq('source', 'strava')
          .gte('workout_date', weekStart).lte('workout_date', weekEnd)
          .order('id').range(offset, offset + pageSize - 1);
        if (error || !data) throw new Error('Recap unavailable');
        for (const workout of data) {
          if (!workout.external_activity_id?.startsWith('steps_')) totals.workoutCount++;
          totals.totalSteps += workout.steps ?? 0;
          totals.totalPts += calculatePoints(workout);
        }
        if (data.length < pageSize) break;
      }
      if (active) setRecap(totals);
    }
    void load(userId).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [userId, weekStart, weekEnd, attempt]);

  const { workoutCount = 0, totalSteps = 0, totalPts = 0, prevWorkouts = 0 } = recap ?? {};

  async function handleShare() {
    const diff = workoutCount - prevWorkouts;
    const previousLabel = isCurrentWeek ? 'these days last week' : 'the previous week';
    const diffText = diff > 0 ? `↑ ${diff} more than ${previousLabel}` : diff < 0 ? `↓ ${Math.abs(diff)} fewer than ${previousLabel}` : `Same as ${previousLabel}`;
    await Share.share({
      message:
        `${isCurrentWeek ? 'My week so far' : 'My weekly recap'} on StreakWar 💪 · ${format(weekStartDate, 'MMM d')}–${format(weekEndDate, 'MMM d')}\n` +
        `${workoutCount} workout${workoutCount === 1 ? '' : 's'} · ${totalSteps.toLocaleString()} steps\n` +
        `🔥 ${streak?.current_streak ?? 0}-day streak\n` +
        (isCurrentWeek && myRank != null ? `${tierMeta.emoji} #${myRank} in ${tierMeta.label} League\n` : '') +
        `+${totalPts} pts · ${diffText}\n\n` +
        `Join me on StreakWar!`,
    });
  }

  const workoutDiff = workoutCount - prevWorkouts;

  function getWeeklyHeadline(): string {
    const diff = workoutCount - prevWorkouts;
    if (workoutCount === 0) return isCurrentWeek ? 'Your week starts with one workout' : 'A fresh start this week';
    if (workoutCount >= 5) return "Incredible week! 🔥 You're on fire!";
    if (diff >= 2) return "You crushed it this week! 🚀";
    if (diff >= 0) return 'Finding your rhythm';
    return 'Every workout counts';
  }

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      <View style={s.header}>
        <TouchableOpacity accessibilityRole="button" style={s.headerAction} onPress={() => navigation.goBack()}>
          <Text style={s.back}>← Back</Text>
        </TouchableOpacity>
        <Text style={s.title} accessibilityRole="header">Weekly Recap</Text>
      </View>

      {error ? (
        <View style={s.status}>
          <Text style={s.statusText}>Could not load your weekly recap.</Text>
          <TouchableOpacity accessibilityRole="button" style={s.headerAction} onPress={() => setAttempt(n => n + 1)}>
            <Text style={s.shareBtn}>Try again</Text>
          </TouchableOpacity>
        </View>
      ) : recap === null ? (
        <View style={s.status}><ActivityIndicator accessibilityLabel="Loading weekly recap" color={C.primary} /></View>
      ) : (
      <ScrollView contentContainerStyle={s.scroll}>
        <View style={s.heroSection}>
          <Text style={s.heroHeadline}>{getWeeklyHeadline()}</Text>
          <Text style={s.heroSub}>
            {isCurrentWeek ? 'Week so far · ' : 'Week of '}{format(weekStartDate, 'MMM d')}
            {' — '}{format(weekEndDate, 'MMM d, yyyy')}
          </Text>
        </View>

        {isCurrentWeek && myRank != null && <View style={[s.leagueCard, { borderColor: (tierMeta?.color ?? '#B45309') + '40' }]}>
          <Text style={[s.leagueTier, { color: tierMeta?.color ?? '#B45309' }]}>
            {tierMeta?.emoji} {tierMeta?.label} League
          </Text>
          <Text style={s.leagueRank}>#{myRank} of {members.length}</Text>
        </View>}

        <View style={s.statsGrid}>
          {[
            { icon: '💪', value: workoutCount, label: 'Workouts',
              sub: `${workoutDiff === 0 ? 'Same as' : `${workoutDiff > 0 ? '↑' : '↓'} ${Math.abs(workoutDiff)} vs`} ${isCurrentWeek ? 'same days last week' : 'previous week'}`,
              subColor: workoutDiff > 0 ? '#22C55E' : workoutDiff < 0 ? '#EF4444' : C.muted,
            },
            { icon: '👟', value: totalSteps.toLocaleString(), label: 'Steps', sub: '', subColor: C.muted },
            { icon: '⭐', value: `+${totalPts}`, label: 'Points', sub: 'during this period', subColor: C.muted },
            { icon: '🔥', value: streak?.current_streak ?? 0, label: 'Current streak', sub: `${streak?.longest_streak ?? 0} day best`, subColor: C.muted },
          ].map(({ icon, value, label, sub, subColor }) => (
            <View key={label} style={s.statCard}>
              <Text style={s.statIcon}>{icon}</Text>
              <Text style={s.statValue}>{value}</Text>
              <Text style={s.statLabel}>{label}</Text>
              {sub ? <Text style={[s.statSub, { color: subColor }]}>{sub}</Text> : null}
            </View>
          ))}
        </View>

        <TouchableOpacity accessibilityRole="button" style={s.shareCard} onPress={handleShare} activeOpacity={0.85}>
          <Text style={s.shareCardTitle}>Share your week</Text>
        </TouchableOpacity>
      </ScrollView>)}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', gap: 20, alignItems: 'center', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16 },
  back: { color: C.muted, fontSize: 14, fontWeight: '600', fontFamily: F.medium },
  title: { fontSize: 17, fontWeight: '800', fontFamily: F.disp, color: C.text },
  shareBtn: { color: C.primary, fontSize: 14, fontWeight: '700', fontFamily: F.bold },
  scroll: { padding: 20, paddingBottom: 80, gap: 16 },
  leagueCard: { borderWidth: 2, borderRadius: 16, padding: 20, alignItems: 'center', gap: 6, backgroundColor: C.card },
  leagueTier: { fontSize: 22, fontWeight: '900', fontFamily: F.disp },
  leagueRank: { fontSize: 32, fontWeight: '900', fontFamily: F.disp, color: C.text },
  status: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  statusText: { color: C.text2, fontFamily: F.ui, fontSize: 15 },
  headerAction: { minHeight: 44, justifyContent: 'center' },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statCard: { width: '47%', backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 14, padding: 16, alignItems: 'center', gap: 4 },
  statIcon: { fontSize: 24 },
  statValue: { fontSize: 30, fontWeight: '900', fontFamily: F.disp, color: C.text },
  statLabel: { fontSize: 12, color: C.muted, fontWeight: '600', fontFamily: F.medium },
  statSub: { fontSize: 10, color: C.muted, textAlign: 'center' },
  heroSection:   { alignItems: 'center', paddingBottom: 4 },
  heroHeadline:  { fontSize: 26, fontWeight: '900', fontFamily: F.disp, color: C.text, textAlign: 'center', lineHeight: 32 },
  heroSub:       { fontSize: 13, color: C.muted, marginTop: 4, textAlign: 'center' },
  shareCard: { backgroundColor: C.primary, borderRadius: 14, paddingVertical: 18, alignItems: 'center', gap: 4, marginTop: 8 },
  shareCardTitle: { color: '#000', fontSize: 16, fontWeight: '800', fontFamily: F.disp },
});
