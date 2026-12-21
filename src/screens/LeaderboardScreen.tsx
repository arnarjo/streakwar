import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, StatusBar,
  Share, Alert, Modal, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { getInitials } from '../lib/utils';
import { leagueWeek } from '../lib/dateUtils';
import { useAuth } from '../hooks/useAuth';
import { useLeaderboard } from '../hooks/useLeaderboard';
import { useLocalLeaderboard } from '../hooks/useLocalLeaderboard';
import { useStreaks } from '../hooks/useStreaks';
import { useLeague } from '../hooks/useLeague';
import { LEAGUE_TIER_META } from '../types/database';
import type { LeagueTier } from '../types/database';
import { C, F } from '../theme';
import { LeagueTab } from '../components/LeagueTab';
import { RankingsTab } from '../components/RankingsTab';
import { LeaderboardCountryPicker } from '../components/LeaderboardCountryPicker';

type Tab = 'league' | 'world' | 'local' | 'friends';
const NUDGE_EMOJIS = ['💪', '🔥', '👏', '😤', '⚡'];

export default function LeaderboardScreen() {
  const { profile, refreshProfile } = useAuth();
  const userId = profile?.id ?? '';
  const { streak } = useStreaks(userId);

  const {
    globalBoard, friendsBoard,
    following, myGlobalRank,
    loading, fetchGlobal, fetchFriends,
    follow, unfollow,
  } = useLeaderboard(userId);

  const { members: leagueMembers, myRank: leagueRank, myTier, loading: leagueLoading, refresh: refreshLeague } = useLeague(userId);
  const tierMeta = LEAGUE_TIER_META[myTier as LeagueTier];

  const [tab, setTab] = useState<Tab>('league');
  const [showCountryPicker, setShowCountryPicker] = useState(false);
  const local = useLocalLeaderboard(userId, tab === 'local');
  const [nudgeTarget, setNudgeTarget] = useState<{ id: string; name: string } | null>(null);
  const [nudgeSending, setNudgeSending] = useState(false);
  const [nudgedToday, setNudgedToday] = useState<Set<string>>(new Set());

  useEffect(() => { fetchGlobal(); fetchFriends(); }, [fetchGlobal, fetchFriends]);

  const onRefresh = useCallback(() => {
    void Promise.all([fetchGlobal(), fetchFriends(), refreshProfile()]);
  }, [fetchGlobal, fetchFriends, refreshProfile]);

  async function sendNudge(receiverId: string, emoji?: string) {
    setNudgeSending(true);
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { setNudgeSending(false); return; }
    try {
      const resp = await fetch(
        `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/send-nudge`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ receiver_id: receiverId, emoji }),
        },
      );
      const json = await resp.json();
      if (resp.status === 429) {
        Alert.alert('Already sent', 'You have already nudged this person today.');
      } else if (json.success) {
        setNudgedToday(prev => new Set(prev).add(receiverId));
      }
    } catch {
      Alert.alert('Error', 'Could not send nudge.');
    }
    setNudgeSending(false);
    setNudgeTarget(null);
  }

  const data = tab === 'local' ? local.board?.rows ?? [] : tab === 'world' ? globalBoard : friendsBoard;
  const friendIndex = friendsBoard.findIndex(p => p.id === userId);
  const friendRank = friendsBoard.length > 1 && friendIndex >= 0 ? friendIndex + 1 : null;
  const myRank = tab === 'league' ? leagueRank : tab === 'friends' ? friendRank
    : tab === 'local' ? local.board?.myRank ?? null : myGlobalRank;
  const rankScope = tab === 'league' ? `in ${tierMeta.label} League` : tab === 'friends' ? 'among friends'
    : tab === 'local' ? `in ${local.board?.country.name ?? 'my country'}` : 'globally';
  const points = tab === 'league' ? leagueMembers.find(p => p.user_id === userId)?.weekly_points : profile?.total_points;

  async function handleShare() {
    const label = tab === 'league' ? 'this week' : 'all-time';
    await Share.share({
      message:
        `🔥 ${streak?.current_streak ?? 0}-day streak on StreakWar!\n` +
        (points != null ? `⭐ ${points.toLocaleString()} points ${label}\n` : '') +
        (myRank ? `Ranked #${myRank} ${rankScope}\n` : '') +
        `\nCan you beat me? Download StreakWar and compete! 💪`,
    });
  }

  const leagueDaysLeft = leagueWeek().daysLeft;
  const footerUserInData = data.some(item => item.id === userId);
  const footerMyPts = profile?.total_points ?? 0;
  const footerMyInitials = getInitials(profile?.full_name ?? profile?.username);

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />

      <View style={s.header}>
        <View style={{ flex: 1, paddingRight: 8 }}>
          <Text style={s.title} numberOfLines={1} adjustsFontSizeToFit>Leaderboard</Text>
          <Text style={s.subtitle}>
            {myRank
              ? `#${myRank} ${rankScope} · ${myRank === 1 ? "You're leading! 🥇" : `Keep pushing to reach #${myRank - 1}!`}`
              : 'Log workouts to rank up'}
          </Text>
        </View>
        <View style={s.headerRight}>
          <TouchableOpacity style={s.shareBtn} onPress={handleShare} activeOpacity={0.7} accessibilityLabel="Share your ranking" accessibilityRole="button">
            <Text style={s.shareBtnText}>Share</Text>
          </TouchableOpacity>
          <View style={s.myPtsBadge}>
            <Text style={s.myPtsNum}>{(profile?.total_points ?? 0).toLocaleString()}</Text>
            <Text style={s.myPtsLabel}>total pts</Text>
          </View>
        </View>
      </View>

      <TouchableOpacity style={s.scoringLink} accessibilityRole="button" onPress={() => Alert.alert('How points work', 'Standard scoring gives you 1 point per workout, plus 1 per full 1,000 steps, kilometre or 30 minutes. Challenges can set their own scoring rules.')}>
        <Text style={s.scoringLabel}>How points work ›</Text>
      </TouchableOpacity>

      <View style={s.tabs}>
        {([
          { key: 'league' as Tab, label: 'League' },
          { key: 'world' as Tab, label: 'All-time' },
          { key: 'local' as Tab, label: 'Local' },
          { key: 'friends' as Tab, label: 'Friends' },
        ]).map(({ key, label }) => (
          <TouchableOpacity key={key} style={[s.tab, tab === key && s.tabActive]} onPress={() => setTab(key)} accessibilityLabel={`Select ${label} tab`} accessibilityRole="tab" accessibilityState={{ selected: tab === key }}>
            <Text style={[s.tabText, tab === key && s.tabTextActive]} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {tab === 'local' && local.board && (
        <View style={s.localHeader}>
          <Text accessibilityRole="header" style={s.localTitle}>{local.board.country.name} · All-time</Text>
          <TouchableOpacity style={s.localAction} accessibilityRole="button" onPress={() => setShowCountryPicker(true)}>
            <Text style={s.localActionText}>Change country</Text>
          </TouchableOpacity>
        </View>
      )}
      {tab === 'local' && local.error && (
        <TouchableOpacity style={[s.localHeader, s.localAction]} accessibilityRole="button" onPress={local.refresh}>
          <Text style={s.localActionText}>Couldn’t load local rankings. Try again</Text>
        </TouchableOpacity>
      )}

      {tab === 'league' ? (
        <LeagueTab
          leagueMembers={leagueMembers}
          myTier={myTier as LeagueTier}
          loading={leagueLoading}
          onRefresh={refreshLeague}
          userId={userId}
          nudgedToday={nudgedToday}
          onNudge={(id, name) => setNudgeTarget({ id, name })}
          daysLeft={leagueDaysLeft}
          onBrowseMembers={() => setTab('world')}
        />
      ) : tab === 'local' && !local.board ? (
        <View style={s.localEmpty}>
          {local.loading ? <ActivityIndicator color={C.primary} /> : !local.error && (
            <>
              <Text accessibilityRole="header" style={s.localTitle}>Compete in your country</Text>
              <Text style={s.localDescription}>Choose a country to join its leaderboard.</Text>
              <TouchableOpacity style={[s.localAction, s.chooseCountry]} accessibilityRole="button" onPress={() => setShowCountryPicker(true)}>
                <Text style={s.chooseCountryText}>Choose a country</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      ) : (
        <RankingsTab
          data={data}
          onBrowseMembers={() => setTab('world')}
          tab={tab}
          loading={tab === 'local' ? local.loading : loading}
          onRefresh={tab === 'local' ? local.refresh : onRefresh}
          userId={userId}
          following={following}
          onFollow={follow}
          onUnfollow={unfollow}
          nudgedToday={nudgedToday}
          onNudge={(id, name) => setNudgeTarget({ id, name })}
          myRank={myRank}
          footerUserInData={footerUserInData}
          footerMyPts={footerMyPts}
          footerMyInitials={footerMyInitials}
          profile={profile}
        />
      )}
      {showCountryPicker && <LeaderboardCountryPicker currentCode={local.board?.country.code}
        onClose={() => setShowCountryPicker(false)} onSelect={local.chooseCountry} />}

      <Modal visible={!!nudgeTarget} transparent animationType="fade" onRequestClose={() => setNudgeTarget(null)}>
        <TouchableOpacity style={s.modalOverlay} activeOpacity={1} onPress={() => setNudgeTarget(null)}>
          <View style={s.nudgeModal}>
            <Text style={s.nudgeModalTitle}>Nudge {nudgeTarget?.name?.split(' ')[0]}</Text>
            <View style={s.nudgeEmojiRow}>
              {NUDGE_EMOJIS.map(emoji => (
                <TouchableOpacity
                  key={emoji}
                  style={s.nudgeEmojiBtn}
                  onPress={() => sendNudge(nudgeTarget!.id, emoji)}
                  disabled={nudgeSending}
                >
                  <Text style={s.nudgeEmoji}>{emoji}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity
              style={[s.nudgeTextBtn, nudgeSending && { opacity: 0.5 }]}
              onPress={() => sendNudge(nudgeTarget!.id)}
              disabled={nudgeSending}
            >
              {nudgeSending
                ? <ActivityIndicator color="#000" size="small" />
                : <Text style={s.nudgeTextBtnText}>💪 Get moving!</Text>}
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container:       { flex: 1, backgroundColor: C.bg },
  header:          { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 10 },
  title:           { fontSize: 24, fontWeight: '800', fontFamily: F.disp, color: C.text, letterSpacing: -0.5 },
  subtitle:        { fontSize: 13, color: C.muted, marginTop: 2 },
  headerRight:     { flexDirection: 'row', alignItems: 'center', gap: 8 },
  shareBtn:        { backgroundColor: C.cardAlt, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1, borderColor: C.border, minHeight: 44, justifyContent: 'center' },
  shareBtnText:    { fontSize: 12, fontWeight: '700', fontFamily: F.bold, color: C.text },
  myPtsBadge:      { backgroundColor: C.primary + '18', borderWidth: 1, borderColor: C.primary + '35', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 7, alignItems: 'center' },
  myPtsNum:        { fontSize: 15, fontWeight: '900', fontFamily: F.disp, color: C.primary },
  myPtsLabel:      { fontSize: 11, color: C.primary, fontWeight: '600', fontFamily: F.medium, marginTop: 1 },
  scoringLink: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: 44, marginHorizontal: 20 },
  scoringLabel: { color: C.primary, fontSize: 13, fontFamily: F.medium },
  tabs:            { flexDirection: 'row', marginHorizontal: 16, marginBottom: 10, backgroundColor: C.card, borderRadius: 13, padding: 3, gap: 3 },
  tab:             { flex: 1, minHeight: 44, justifyContent: 'center', paddingVertical: 8, alignItems: 'center', borderRadius: 10 },
  tabActive:       { backgroundColor: C.surface },
  tabText:         { fontSize: 13, fontFamily: F.medium, color: C.muted },
  tabTextActive:   { color: C.text, fontFamily: F.bold },
  localHeader: { marginHorizontal: 16, marginBottom: 8, flexDirection: 'row', flexWrap: 'wrap',
    alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  localTitle: { color: C.text, fontFamily: F.bold, fontSize: 16, flexShrink: 1 },
  localAction: { minHeight: 44, justifyContent: 'center' },
  localActionText: { color: C.primary, fontFamily: F.bold, fontSize: 13 },
  localEmpty: { paddingHorizontal: 24, paddingVertical: 22, alignItems: 'flex-start', gap: 8 },
  localDescription: { color: C.text2, fontFamily: F.ui, fontSize: 14 },
  chooseCountry: { backgroundColor: C.primary, borderRadius: 10, paddingHorizontal: 14, marginTop: 4 },
  chooseCountryText: { color: C.onPrimary, fontFamily: F.bold, fontSize: 14 },
  modalOverlay:    { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' },
  nudgeModal:      { backgroundColor: C.card, borderRadius: 20, padding: 24, alignItems: 'center', gap: 16, width: 280, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  nudgeModalTitle: { fontSize: 16, fontWeight: '800', fontFamily: F.disp, color: C.text },
  nudgeEmojiRow:   { flexDirection: 'row', gap: 12 },
  nudgeEmojiBtn:   { width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.06)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  nudgeEmoji:      { fontSize: 26 },
  nudgeTextBtn:    { backgroundColor: C.primary, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12, alignItems: 'center', width: '100%' },
  nudgeTextBtnText:{ color: '#000', fontWeight: '800', fontFamily: F.disp, fontSize: 15 },
});
