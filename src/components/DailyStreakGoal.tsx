import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { STREAK_STEP_GOAL, STREAK_WORKOUT_MINUTES, type DailyStreakActivity } from '../lib/dailyStreak';
import { C, F } from '../theme';

type Props = {
  activity: DailyStreakActivity | null;
  secured: boolean;
  error: boolean;
  onRetry: () => void;
  children?: React.ReactNode;
};

export function DailyStreakGoal({ activity, secured, error, onRetry, children }: Props) {
  const steps = activity?.steps ?? 0;
  const remaining = Math.max(0, STREAK_STEP_GOAL - steps);
  const showRemaining = !secured && activity?.steps != null && remaining > 0;
  const minutes = activity?.longestMinutes ?? 0;
  const workoutMet = minutes >= STREAK_WORKOUT_MINUTES;
  const stepGoal = STREAK_STEP_GOAL.toLocaleString('en-US');

  return (
    <View style={s.section}>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[s.heading, secured && s.secured]}>
        {secured ? '✓ Streak secured for today' : 'Today’s streak'}
      </Text>
      {!secured && <Text style={s.rule}>{stepGoal} steps or one {STREAK_WORKOUT_MINUTES}-minute workout.</Text>}
      {error ? (
        <TouchableOpacity accessibilityRole="button" onPress={onRetry} style={s.retry}>
          <Text style={s.status}>Couldn’t load today’s progress. Try again</Text>
        </TouchableOpacity>
      ) : activity ? (
        <>
          <View style={s.row}>
            <Text style={[s.label, !remaining && s.secured, showRemaining && s.remaining]}>
              {showRemaining ? `${remaining.toLocaleString('en-US')} ${remaining === 1 ? 'step' : 'steps'} to go`
                : remaining === 0 ? '✓ Step goal reached' : 'Daily steps'}
            </Text>
            <Text style={s.numbers}>{activity.steps === null ? 'No steps recorded yet' : `${steps.toLocaleString('en-US')} / ${stepGoal} steps`}</Text>
          </View>
          <View style={s.track} accessible={false} importantForAccessibility="no-hide-descendants">
            <View style={[s.fill, { width: `${Math.min(1, steps / STREAK_STEP_GOAL) * 100}%` }, !remaining ? s.filled : secured && s.securedFill]} />
          </View>
          <Text style={[s.label, workoutMet && s.secured]}>
            {workoutMet ? `✓ ${minutes}-minute workout completed` : minutes
              ? `Longest workout: ${minutes} / ${STREAK_WORKOUT_MINUTES} min` : 'No workout recorded today'}
          </Text>
          {!secured && (!remaining || workoutMet) && <Text style={s.rule}>Goal met · awaiting streak confirmation</Text>}
        </>
      ) : <Text style={s.numbers}>Checking today’s recorded activity…</Text>}
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  section: { paddingHorizontal: 2, paddingVertical: 14, gap: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border },
  heading: { color: C.primarySoft, fontFamily: F.disp, fontSize: 21, letterSpacing: -0.4 },
  rule: { color: C.warmMuted, fontFamily: F.ui, fontSize: 14 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 5, marginTop: 4 },
  label: { color: C.warmText, fontFamily: F.bold, fontSize: 14, flexShrink: 1 },
  numbers: { color: C.warmMuted, fontFamily: F.medium, fontSize: 13, fontVariant: ['tabular-nums'] },
  track: { height: 5, borderRadius: 4, backgroundColor: C.surface, overflow: 'hidden', marginBottom: 3 },
  fill: { height: '100%', borderRadius: 4, backgroundColor: C.goalAccent },
  securedFill: { backgroundColor: C.primary },
  filled: { backgroundColor: C.success },
  remaining: { color: C.goalAccent },
  secured: { color: C.successSoft },
  retry: { minHeight: 44, justifyContent: 'center' },
  status: { color: C.primary, fontFamily: F.bold, fontSize: 14 },
});
