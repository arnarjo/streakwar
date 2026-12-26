import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { CooperativeProgress } from '../lib/cooperativeChallenge';
import { C, F } from '../theme';

type Props = {
  name?: string;
  players: CooperativeProgress[] | null;
  userId: string;
  goal: number;
  error?: boolean;
  checkedInToday?: boolean | null;
  onLog?: () => void;
  onInvite?: () => void;
  onOpen?: () => void;
  /** Set once the week has ended. */
  onRestart?: () => void;
  restarting?: boolean;
  onRetry: () => void;
};

export function CooperativeGoalCard({ name, players, userId, goal, error, checkedInToday, onLog, onInvite, onOpen, onRestart, restarting, onRetry }: Props) {
  const ordered = [...(players ?? [])].sort((a, b) => Number(b.user_id === userId) - Number(a.user_id === userId));
  const waitingForFriend = ordered.length === 1;
  const complete = ordered.length === 2 && ordered.every(player => (player.active_days ?? 0) >= goal);
  // The server hides the day count of someone you blocked or who blocked you.
  const blocked = ordered.some(player => player.active_days === null);
  return (
    <View style={s.card}>
      <Text style={s.kicker}>{complete ? 'Goal reached together' : onRestart ? 'Week ended' : 'Weekly goal'}</Text>
      {!!name && <Text style={s.title} accessibilityRole="header">{name}</Text>}
      <Text style={s.hint}>{goal} active days each</Text>
      {ordered.map(player => {
        const dayCount = Math.min(player.active_days ?? 0, goal);
        const name = player.user_id === userId ? 'You' : player.name;
        return (
          <View key={player.user_id} style={s.player}>
            <View style={s.playerLine}>
              <Text style={s.playerName}>{name}</Text>
              {player.active_days !== null && <Text style={s.days}>{dayCount}/{goal} days</Text>}
            </View>
            {player.active_days !== null && <View style={s.segments} accessibilityElementsHidden importantForAccessibility="no">
              {Array.from({ length: goal }, (_, i) => (
                <View key={i} style={[s.segment, i < dayCount && s.segmentFilled]} />
              ))}
            </View>}
          </View>
        );
      })}
      {error ? (
        <TouchableOpacity style={s.textAction} onPress={onRetry} accessibilityRole="button">
          <Text style={s.actionText}>Could not refresh progress. Try again</Text>
        </TouchableOpacity>
      ) : players === null ? (
        <Text style={s.hint}>Loading progress…</Text>
      ) : waitingForFriend ? (
        <Text style={s.hint}>Waiting for a friend to join.</Text>
      ) : null}
      {checkedInToday && <Text style={s.checkedIn}>Today counts toward your goal.</Text>}
      {!!onLog && (
        <TouchableOpacity style={s.primary} onPress={onLog} accessibilityRole="button">
          <Text style={s.primaryText}>{checkedInToday ? 'Log another workout' : 'Log team workout'}</Text>
        </TouchableOpacity>
      )}
      {!!onRestart && !blocked && (
        <TouchableOpacity style={[s.primary, restarting && { opacity: 0.5 }]} onPress={onRestart} disabled={restarting}
          accessibilityRole="button" accessibilityState={{ disabled: !!restarting }}>
          <Text style={s.primaryText}>{restarting ? 'Starting...' : 'Another week together'}</Text>
        </TouchableOpacity>
      )}
      {((waitingForFriend && !!onInvite) || !!onOpen) && (
        <View style={s.links}>
          {waitingForFriend && !!onInvite && (
            <TouchableOpacity style={s.textAction} onPress={onInvite} accessibilityRole="button">
              <Text style={s.actionText}>Invite a friend</Text>
            </TouchableOpacity>
          )}
          {!!onOpen && (
            <TouchableOpacity style={s.textAction} onPress={onOpen} accessibilityRole="button">
              <Text style={s.actionText}>View challenge</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#261D1A', borderWidth: 1, borderColor: '#54372C', borderRadius: 19, padding: 16, gap: 10, marginBottom: 14 },
  kicker: { color: C.primary, fontFamily: F.bold, fontSize: 13 },
  title: { color: C.text, fontFamily: F.disp, fontSize: 21 },
  player: { gap: 5 },
  playerLine: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  playerName: { color: C.text, fontFamily: F.bold, flex: 1 },
  days: { color: C.muted, fontFamily: F.medium, fontVariant: ['tabular-nums'] },
  segments: { flexDirection: 'row', gap: 5 },
  segment: { flex: 1, height: 5, borderRadius: 3, backgroundColor: '#563C32' },
  segmentFilled: { backgroundColor: C.primary },
  hint: { color: C.muted, fontFamily: F.ui, fontSize: 13 },
  checkedIn: { color: C.success, fontFamily: F.medium, fontSize: 13 },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  textAction: { minHeight: 44, justifyContent: 'center' },
  actionText: { color: C.primary, fontFamily: F.bold, fontSize: 13 },
  primary: { minHeight: 48, justifyContent: 'center', borderRadius: 12, backgroundColor: C.primary, paddingHorizontal: 14 },
  primaryText: { color: C.onPrimary, fontFamily: F.bold, fontSize: 15 },
});
