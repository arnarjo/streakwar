import React from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl, TouchableOpacity, useWindowDimensions } from 'react-native';
import type { LeagueMember, LeagueTier } from '../types/database';
import { LEAGUE_TIER_META } from '../types/database';
import { getInitials, formatPts } from '../lib/utils';
import { C, F } from '../theme';
import { medalOrRank, rankColor, stackRankRow } from '../lib/rankUtils';

interface Props {
  leagueMembers: LeagueMember[];
  myTier: LeagueTier;
  loading: boolean;
  onRefresh: () => void;
  userId: string;
  nudgedToday: Set<string>;
  onNudge: (id: string, name: string) => void;
  daysLeft: number;
  onBrowseMembers: () => void;
}

export function LeagueTab({ leagueMembers, myTier, loading, onRefresh, userId, nudgedToday, onNudge, daysLeft, onBrowseMembers }: Props) {
  const tierMeta = LEAGUE_TIER_META[myTier];
  const { width, fontScale } = useWindowDimensions();
  const stacked = stackRankRow(width, fontScale);

  return (
    <FlatList
      data={leagueMembers}
      keyExtractor={m => m.user_id}
      contentContainerStyle={s.list}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={onRefresh} tintColor={C.primary} />}
      ListHeaderComponent={
        <View style={{ paddingBottom: 8 }}>
          <Text style={s.leagueTitle}>
            {tierMeta?.emoji} {tierMeta?.label} League
          </Text>
          <Text style={s.leagueSubtitle}>
            {myTier !== 'diamond' && 'Top 5 move up · '}{myTier !== 'bronze' && 'Bottom 5 can move down · '}{daysLeft} day{daysLeft !== 1 ? 's' : ''} left
          </Text>
          {leagueMembers.length === 0 && !loading && (
            <View style={s.empty}>
              <Text style={s.emptyText}>
                Your league group is being set up.
              </Text>
              <TouchableOpacity accessibilityRole="button" style={s.browse} onPress={onBrowseMembers}><Text style={s.browseLabel}>Explore the leaderboard</Text></TouchableOpacity>
            </View>
          )}
        </View>
      }
      renderItem={({ item, index }) => {
        const rank = index + 1;
        const isMe = item.user_id === userId;
        const isPromotion = rank <= 5 && myTier !== 'diamond';
        const isRelegation = !isPromotion && myTier !== 'bronze' && rank > leagueMembers.length - 5;
        // Zone labels only help when the group is big enough to split; the subtitle already states the rule.
        const showZone = leagueMembers.length > 5;
        const name = item.full_name ?? item.username;
        const avatarInitials = getInitials(name);
        return (
          <View style={[
            s.row,
            stacked && s.rowStacked,
            isMe && s.rowMe,
            isPromotion && s.rowPromotion,
            isRelegation && s.rowRelegation,
            rank === 1 && s.rowGold,
            rank === 2 && s.rowSilver,
            rank === 3 && s.rowBronze,
          ]}>
            <Text style={[s.rankText, { color: rankColor(rank) }]} numberOfLines={1}>{medalOrRank(rank)}</Text>
            <View style={[s.avatar, isMe && s.avatarMe]}>
              <Text style={[s.avatarText, isMe && { color: C.primary }]} maxFontSizeMultiplier={1.3}>{avatarInitials}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.memberName} numberOfLines={2}>{name}{isMe ? ' (you)' : ''}</Text>
              {showZone && isPromotion && <Text style={s.promotionLabel}>↑ Promotion zone</Text>}
              {showZone && isRelegation && <Text style={s.relegationLabel}>↓ Relegation zone</Text>}
            </View>
            <View style={[s.actions, stacked && s.actionsStacked]}>
              <Text style={[s.pts, !item.weekly_points && s.ptsZero]}>{formatPts(item.weekly_points)}</Text>
              {!isMe && (
                <TouchableOpacity
                  style={[s.nudgeBtn, nudgedToday.has(item.user_id) && s.nudgeBtnDone]}
                  onPress={() => onNudge(item.user_id, item.full_name ?? item.username)}
                  accessibilityLabel={nudgedToday.has(item.user_id) ? 'Already nudged' : `Nudge ${item.full_name ?? item.username ?? 'this person'}`}
                  accessibilityRole="button"
                >
                  <Text style={s.nudgeBtnText}>{nudgedToday.has(item.user_id) ? '✓' : '💪'}</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        );
      }}
    />
  );
}

const s = StyleSheet.create({
  list:           { paddingHorizontal: 16, paddingBottom: 100 },
  leagueTitle:    { fontSize: 20, fontWeight: '900', fontFamily: F.disp, color: C.text, letterSpacing: -0.5, marginBottom: 4 },
  leagueSubtitle: { fontSize: 12, color: C.muted, marginBottom: 12 },
  empty:          { paddingVertical: 24, alignItems: 'center' },
  browse: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 14 },
  browseLabel: { color: C.primary, fontFamily: F.bold, fontSize: 14 },
  emptyText:      { fontSize: 14, color: C.muted, textAlign: 'center', lineHeight: 20 },
  row:            { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 12, marginBottom: 6, gap: 10 },
  rowStacked:     { flexWrap: 'wrap' },
  rowMe:          { borderColor: C.primary + '60', backgroundColor: C.primary + '10' },
  rowPromotion:   { borderLeftWidth: 3, borderLeftColor: C.success },
  rowRelegation:  { borderLeftWidth: 3, borderLeftColor: C.error },
  rowGold:        { borderLeftWidth: 3, borderLeftColor: C.gold },
  rowSilver:      { borderLeftWidth: 3, borderLeftColor: C.silver },
  rowBronze:      { borderLeftWidth: 3, borderLeftColor: C.bronze },
  rankText:       { fontSize: 14, fontWeight: '800', fontFamily: F.disp, minWidth: 32, textAlign: 'center' },
  avatar:         { width: 36, height: 36, borderRadius: 18, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' },
  avatarMe:       { backgroundColor: C.primary + '20' },
  avatarText:     { fontSize: 13, fontWeight: '800', fontFamily: F.disp, color: C.muted },
  memberName:     { fontSize: 14, fontWeight: '700', fontFamily: F.bold, color: C.text },
  promotionLabel: { fontSize: 11, color: C.success, fontWeight: '700', fontFamily: F.bold, marginTop: 2 },
  relegationLabel:{ fontSize: 11, color: C.error, fontWeight: '700', fontFamily: F.bold, marginTop: 2 },
  actions:        { flexDirection: 'row', alignItems: 'center', gap: 10 },
  actionsStacked: { width: '100%', justifyContent: 'flex-end' },
  pts:            { fontSize: 15, fontWeight: '900', fontFamily: F.disp, color: C.text },
  ptsZero:        { color: C.muted },
  nudgeBtn:       { width: 48, height: 48, borderRadius: 24, borderWidth: 1.5, borderColor: C.muted, alignItems: 'center', justifyContent: 'center' },
  nudgeBtnDone:   { backgroundColor: C.surface },
  nudgeBtnText:   { fontSize: 14, lineHeight: 16 },
});
