import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { differenceInCalendarDays, parseISO } from 'date-fns';
import type { FitnessChallenge } from '../types/database';
import { SCORING_MODE_LABELS } from '../types/database';
import { C, F } from '../theme';

type Props = {
  challenge: FitnessChallenge;
  onPress: () => void;
  compact?: boolean;
};

export default function ChallengeCard({ challenge, onPress, compact }: Props) {
  const today = new Date();
  const start = parseISO(challenge.start_date);
  const end = parseISO(challenge.end_date);
  const daysToStart = differenceInCalendarDays(start, today);
  const daysLeft = differenceInCalendarDays(end, today) + 1;
  const ended = challenge.status === 'completed' || daysLeft <= 0;
  const active = !ended && daysToStart <= 0;
  let statusLabel = 'Ended';
  if (!ended) {
    statusLabel = !active
      ? daysToStart === 1 ? 'Starts tomorrow' : `Starts in ${daysToStart} days`
      : daysLeft === 1 ? 'Last day' : `${daysLeft} days left`;
  }
  const statusColor = active ? (daysLeft <= 1 ? C.primary : C.success) : C.muted;

  const scoring = (challenge.scoring_modes ?? []).slice(0, 2).map(mode => {
    const label = SCORING_MODE_LABELS[mode] ?? mode;
    return label.slice(label.indexOf(' ') + 1);
  }).join(' · ');
  const participantCount = challenge.participant_count;
  const players = participantCount == null ? '' : challenge.max_participants != null
    ? `${participantCount}/${challenge.max_participants} players`
    : `${participantCount} ${participantCount === 1 ? 'player' : 'players'}`;
  const score = challenge.my_score == null ? '' : `${challenge.my_score.toLocaleString('en-US')} pts`;
  const rank = challenge.my_rank == null ? '' : `#${challenge.my_rank}`;
  const details = challenge.cooperative_goal_days
    ? `Together · ${challenge.cooperative_goal_days} active days each`
    : [scoring, score, rank].filter(Boolean).join(' · ');
  const totalDays = differenceInCalendarDays(end, start) + 1;
  const progress = `${Math.max(0, Math.min(100, ((totalDays - daysLeft) / Math.max(1, totalDays)) * 100))}%` as const;

  return (
    <TouchableOpacity
      style={[s.card, compact && s.compact]}
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={[challenge.name, statusLabel, details].filter(Boolean).join('. ')}
    >
      <View style={s.topRow}>
        <View style={s.heading}>
          <Text style={s.name} numberOfLines={2}>{challenge.name}</Text>
          {!!details && <Text style={s.details}>{details}</Text>}
        </View>
        <Text style={[s.status, { color: statusColor }]}>{statusLabel}</Text>
      </View>
      {!compact && active && (
        <View style={s.progressTrack} accessibilityElementsHidden importantForAccessibility="no">
          <View style={[s.progressFill, { width: progress }]} />
        </View>
      )}
      {!compact && !!players && <Text style={s.details}>{players}</Text>}
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.border, padding: 16, marginBottom: 10, gap: 11 },
  compact: { padding: 13, borderRadius: 14 },
  topRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 },
  heading: { flexGrow: 1, flexShrink: 1, flexBasis: 140, gap: 4 },
  name: { fontSize: 16, fontFamily: F.bold, color: C.text },
  details: { fontSize: 13, fontFamily: F.medium, color: C.muted, fontVariant: ['tabular-nums'] },
  status: { fontSize: 12, fontFamily: F.bold, fontVariant: ['tabular-nums'] },
  progressTrack: { height: 4, backgroundColor: C.surface, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: C.primary, borderRadius: 2 },
});
