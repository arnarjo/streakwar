import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  RefreshControl, Alert, ScrollView, AppState,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import { SCORING_MODE_LABELS } from '../types/database';
import type { FitnessChallenge } from '../types/database';
import { C, F, a } from '../theme';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Props = {
  header?: React.ReactNode;
  myChallenges: FitnessChallenge[];
  joinPublic: (challengeId: string) => Promise<{ error: string | null }>;
};

type JoinButtonProps = {
  item: FitnessChallenge;
  joined: boolean;
  full: boolean;
  busy: boolean;
  onJoin: (item: FitnessChallenge) => void;
  onOpen: () => void;
};

function JoinButton({ item, joined, full, busy, onJoin, onOpen }: JoinButtonProps) {
  return (
    <TouchableOpacity
      style={[s.joinBtn, !joined && full && s.joinBtnDisabled]}
      onPress={joined ? onOpen : () => onJoin(item)}
      disabled={(!joined && full) || busy}
      accessibilityRole="button"
      accessibilityLabel={joined ? `Open ${item.name}` : full ? `${item.name} is full` : `Join ${item.name}`}
    >
      <Text style={[s.joinBtnText, !joined && full && s.joinBtnTextDisabled]}>
        {busy ? '…' : joined ? 'Open' : full ? 'Full' : 'Join'}
      </Text>
    </TouchableOpacity>
  );
}

const BADGE_STYLE: Record<string, { border: string; badge: string; label: string }> = {
  daily:   { border: '#10B981', badge: '#10B98120', label: 'Daily' },
  weekly:  { border: C.primary, badge: a(C.primary, 0.125), label: 'Weekly' },
  monthly: { border: C.gold,    badge: a(C.gold, 0.125), label: 'Monthly' },
  none:    { border: C.muted,  badge: 'rgba(255,255,255,0.04)', label: 'Special' },
  community: { border: C.muted, badge: 'rgba(255,255,255,0.04)', label: 'Community' },
};

const DAY_MS = 86_400_000;

function timingLabel(startDate: string, endDate: string) {
  const today = Date.parse(new Date().toISOString().slice(0, 10));
  const startsIn = (Date.parse(startDate) - today) / DAY_MS;
  if (startsIn > 0) return startsIn === 1 ? 'Starts tomorrow' : `Starts in ${startsIn} days`;
  const daysLeft = (Date.parse(endDate) - today) / DAY_MS + 1;
  if (daysLeft <= 0) return 'Ended';
  return daysLeft === 1 ? 'Last day' : `${daysLeft} days left`;
}

export default function DiscoverChallengesScreen({ header, myChallenges, joinPublic }: Props) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const [challenges, setChallenges] = useState<FitnessChallenge[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [joining, setJoining] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);

    try {
      const { data, error } = await supabase
        .from('fitness_challenges')
        .select('*, challenge_participants(count)')
        .eq('is_public', true)
        .in('status', ['active', 'upcoming'])
        .order('start_date', { ascending: true });
      if (error) throw error;
      const withCount = (data ?? []).map((c) => ({
        ...c,
        participant_count: Number(c.challenge_participants?.[0]?.count ?? 0),
      }));
      setChallenges(withCount);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void load();
    const app = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => app.remove();
  }, [load]));

  async function handleJoin(challenge: FitnessChallenge) {
    if (joining) return;
    setJoining(challenge.id);
    try {
      const { error } = await joinPublic(challenge.id);
      if (error) Alert.alert('Could not join', error);
      else navigation.navigate('ChallengeDetail', { challengeId: challenge.id, challengeName: challenge.name, justJoined: true });
    } catch {
      Alert.alert('Could not confirm membership', 'Check your challenges before trying again.');
    } finally {
      setJoining(null);
    }
  }

  function isJoined(challengeId: string) {
    return myChallenges.some(c => c.id === challengeId);
  }

  function isFull(challenge: FitnessChallenge) {
    return !!(challenge.max_participants && (challenge.participant_count ?? 0) >= challenge.max_participants);
  }

  function ChallengeCard({ item }: { item: FitnessChallenge }) {
    const style = item.is_global ? BADGE_STYLE[item.renewal_type ?? 'none'] ?? BADGE_STYLE.none : BADGE_STYLE.community;
    const modes = item.scoring_modes ?? [];
    const playerCount = item.participant_count ?? 0;
    return (
      <View style={[s.card, { borderColor: style.border + '80' }]}>
        <View style={[s.badge, { backgroundColor: style.badge }]}>
          <Text style={[s.badgeText, { color: style.border }]}>{style.label}</Text>
        </View>
        <View style={s.cardContent}>
          <Text style={s.cardName} numberOfLines={1}>{item.name}</Text>
          {item.is_global && !!item.description && <Text style={s.cardMeta} numberOfLines={2}>{item.description}</Text>}
          <Text style={s.cardMeta}>
            {modes.map(mode => SCORING_MODE_LABELS[mode] ?? mode).join(' · ')}
          </Text>
          <Text style={[s.cardMeta, { marginTop: 2 }]}>
            {playerCount} {playerCount === 1 ? 'player' : 'players'} · {timingLabel(item.start_date, item.end_date)}
          </Text>
        </View>
        <JoinButton
          item={item}
          joined={isJoined(item.id)}
          full={isFull(item)}
          busy={joining === item.id}
          onJoin={handleJoin}
          onOpen={() => navigation.navigate('ChallengeDetail', { challengeId: item.id, challengeName: item.name })}
        />
      </View>
    );
  }

  function Section({ title, items }: { title: string; items: FitnessChallenge[] }) {
    if (items.length === 0) return null;
    return (
      <View style={s.section}>
        <Text style={s.sectionTitle} accessibilityRole="header">{title}</Text>
        {items.map(item => <ChallengeCard key={item.id} item={item} />)}
      </View>
    );
  }

  const officialChallenges = challenges.filter(item => item.is_global);
  const dailyMissions = officialChallenges.filter(item => item.renewal_type === 'daily');
  const weeklyChallenges = officialChallenges.filter(item => item.renewal_type === 'weekly');
  const monthlyChallenges = officialChallenges.filter(item => item.renewal_type === 'monthly');
  const specialChallenges = officialChallenges.filter(item => !item.renewal_type || item.renewal_type === 'none');

  return (
    <ScrollView
      style={s.container}
      contentContainerStyle={{ paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={C.primary} />}
    >
      {header}
      {challenges.length === 0 && !loading && (
        <View style={s.empty}>
          <Text style={s.emptyEmoji}>{loadError ? '⚠️' : '🔍'}</Text>
          <Text style={s.emptyTitle}>{loadError ? 'Failed to load' : 'No challenges yet'}</Text>
          <Text style={s.emptySub}>
            {loadError ? 'Check your connection and pull down to retry' : 'Check back soon'}
          </Text>
        </View>
      )}

      <Section
        title="Daily missions"
        items={dailyMissions}
      />
      <Section title="Weekly challenges" items={weeklyChallenges} />
      <Section title="Monthly challenges" items={monthlyChallenges} />
      <Section
        title="Seasonal challenges"
        items={specialChallenges}
      />
      <Section
        title="Community challenges"
        items={challenges.filter(item => !item.is_global)}
      />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  section: { paddingHorizontal: 20, paddingBottom: 14 },
  sectionTitle: { fontSize: 18, fontFamily: F.bold, color: C.text, marginBottom: 10 },

  card: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    gap: 8,
  },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeText: { fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  cardContent: { flex: 1 },
  cardName: { fontSize: 15, fontWeight: '800', color: C.text, marginBottom: 4 },
  cardMeta: { fontSize: 12, color: C.muted },

  joinBtn: { backgroundColor: C.primary, minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 9, borderRadius: 10 },
  joinBtnDisabled: { backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: C.border },
  joinBtnText: { fontSize: 13, fontFamily: F.bold, color: C.onPrimary },
  joinBtnTextDisabled: { color: C.muted },

  empty: { paddingTop: 60, alignItems: 'center', gap: 8, paddingHorizontal: 32 },
  emptyEmoji: { fontSize: 36 },
  emptyTitle: { fontSize: 16, fontWeight: '800', color: C.text },
  emptySub: { fontSize: 13, color: C.muted, textAlign: 'center' },
});
