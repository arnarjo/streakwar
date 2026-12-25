import React from 'react';
import { ImageBackground, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';
import { C, F } from '../theme';
import { STREAK_MILESTONE_THRESHOLDS } from '../types/database';
import type { UserStreak } from '../types/database';

type Props = {
  streak: UserStreak | null;
  goalReason: string | null;
  firstName?: string | null;
  isNew: boolean;
  frozen: boolean;
  today: string;
  yesterday: string;
  walkingKmYesterday: number;
  onLog: () => void;
  onWeek: () => void;
  onShare: () => void;
  team?: { checkedInToday: boolean; personalGoalComplete: boolean; onLog: () => void; onOpen: () => void };
  children?: React.ReactNode;
};

const reveal = FadeInDown.duration(380).reduceMotion(ReduceMotion.System);
const days = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;

export function HomeWelcome({ streak, goalReason, firstName, isNew, frozen, today, yesterday, walkingKmYesterday, onLog, onWeek, onShare, team, children }: Props) {
  const current = streak?.current_streak ?? 0;
  const checkedIn = streak?.last_active_date === today;
  const earned = checkedIn && !!goalReason;
  const reachedToday = checkedIn && STREAK_MILESTONE_THRESHOLDS.some(days => days === current);
  const next = STREAK_MILESTONE_THRESHOLDS.find(target => target > current);
  const previous = STREAK_MILESTONE_THRESHOLDS.filter(target => target <= current).at(-1) ?? 0;
  const progress = reachedToday || !next ? 1 : (current - previous) / (next - previous);
  const teamDone = team?.checkedInToday || team?.personalGoalComplete;
  const actionLabel = team ? (teamDone ? 'See team progress' : 'Log team workout') : checkedIn ? 'View my week' : 'Log workout';
  const continuing = current > 0 && streak?.last_active_date === yesterday;
  const title = earned ? (firstName ? `You did it, ${firstName}!` : 'You did it!') : team
    ? team.personalGoalComplete ? 'You hit your team goal.' : team.checkedInToday ? 'Team check-in complete.' : 'Move together.'
    : checkedIn
    ? 'Your streak is secure.'
    : continuing
      ? `Make it ${current + 1} days.`
      : isNew ? (firstName ? `You’re in, ${firstName}!` : 'You’re in!') : 'Ready to move?';
  const intro = checkedIn
    ? 'Your streak is up to date. See what you’ve done this week.'
    : walkingKmYesterday >= 0.01
      ? `You walked ${walkingKmYesterday.toLocaleString('en-US', { maximumFractionDigits: 2 })} km yesterday. Ready for another walk?`
      : continuing ? 'You’re one active day away.' : 'Track your steps or log a workout today.';

  return (
    <Animated.View entering={reveal}>
      <ImageBackground
        source={earned
          ? require('../../assets/home-complete.jpg')
          : require('../../assets/home-in-progress.jpg')}
        style={[s.hero, team && s.teamHero]}
        resizeMode="cover"
        accessible={false}
      >
        <LinearGradient
          colors={['rgba(16,19,22,0.04)', 'rgba(16,19,22,0.58)', C.bg]}
          locations={[0, 0.25, 1]}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <Text style={[s.title, team && s.teamTitle, earned && s.celebration]} accessibilityRole="header">{title}</Text>
        <Text style={s.intro}>
          {earned ? goalReason : checkedIn && frozen ? 'A streak freeze protected your streak today.' : team
            ? teamDone ? 'See how you and your teammate are doing.' : 'Log a workout toward your team goal.'
            : intro}
        </Text>
        <TouchableOpacity
          style={s.log}
          onPress={team ? (teamDone ? team.onOpen : team.onLog) : checkedIn ? onWeek : onLog}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          activeOpacity={0.82}
        >
          <Text style={s.logLabel}>{actionLabel}</Text>
          <Text style={s.logIcon} accessible={false}>{teamDone || (!team && checkedIn) ? '→' : '+'}</Text>
        </TouchableOpacity>
      </ImageBackground>

      {children}
      {(teamDone || (!team && checkedIn)) && (
        <TouchableOpacity style={s.share} onPress={onLog} accessibilityRole="button">
          <Text style={s.shareLabel}>Log another workout</Text>
        </TouchableOpacity>
      )}

      {streak && (
        <View style={s.progress}>
          <View style={s.progressTop}>
            <View style={s.count}>
              <Text style={[s.streakNumber, !current && s.streakNumberZero]}>{current}</Text>
              <View>
                <Text style={s.streakLabel}>{current === 1 ? 'day' : 'days'} on a streak</Text>
                <Text style={s.detail}>Best · {days(streak.longest_streak)}</Text>
              </View>
            </View>
            {current > 0 && (
              <TouchableOpacity onPress={onShare} style={s.share} accessibilityRole="button" accessibilityLabel="Share your streak">
                <Text style={s.shareLabel}>Share ↗</Text>
              </TouchableOpacity>
            )}
          </View>
          <View style={s.track} accessibilityElementsHidden importantForAccessibility="no">
            <View style={[s.fill, { width: `${progress * 100}%` }]} />
          </View>
          <Text style={s.detail}>
            {reachedToday ? `${current}-day milestone reached today!` : !current ? 'Be active today to start a new streak' : next ? `${days(next - current)} to your ${next}-day milestone` : '365-day milestone reached'}
          </Text>
        </View>
      )}
    </Animated.View>
  );
}

const s = StyleSheet.create({
  hero: {
    minHeight: 252, justifyContent: 'flex-end', alignItems: 'flex-start', gap: 6,
    overflow: 'hidden', borderRadius: 24, padding: 18, paddingTop: 86,
    backgroundColor: C.card, borderWidth: StyleSheet.hairlineWidth, borderColor: C.borderAlt,
  },
  teamHero: { minHeight: 196, paddingTop: 46 },
  title: { color: C.text, fontFamily: F.disp, fontSize: 32, letterSpacing: -0.9 },
  teamTitle: { color: C.warmText },
  celebration: { color: C.celebration },
  intro: { color: C.warmText, fontFamily: F.medium, fontSize: 14, lineHeight: 20 },
  log: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 18,
    alignSelf: 'stretch', minHeight: 58, marginTop: 8, paddingHorizontal: 18, paddingVertical: 10,
    borderRadius: 14, backgroundColor: C.primary,
  },
  logLabel: { flexShrink: 1, color: C.onPrimary, fontFamily: F.bold, fontSize: 17 },
  logIcon: { color: C.onPrimary, fontFamily: F.bold, fontSize: 22 },
  progress: { paddingHorizontal: 2, marginTop: 14, gap: 7 },
  progressTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  count: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 11 },
  streakNumber: { color: C.primary, fontFamily: F.disp, fontSize: 41, letterSpacing: -1.4, fontVariant: ['tabular-nums'] },
  streakNumberZero: { color: C.muted },
  streakLabel: { color: C.warmText, fontFamily: F.bold, fontSize: 14 },
  detail: { color: C.warmMuted, fontFamily: F.medium, fontSize: 12 },
  share: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 },
  shareLabel: { color: C.primary, fontFamily: F.bold, fontSize: 13 },
  track: { height: 5, borderRadius: 4, backgroundColor: C.surface, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4, backgroundColor: C.primary },
});
