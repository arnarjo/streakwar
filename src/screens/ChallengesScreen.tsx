import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, RefreshControl, TouchableOpacity,
  StatusBar, TextInput, Alert, Modal, KeyboardAvoidingView, Platform, Share,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList, MainTabParamList } from '../navigation/RootNavigator';
import { format, addDays } from 'date-fns';
import { useAuth } from '../hooks/useAuth';
import { useFitnessChallenges } from '../hooks/useFitnessChallenges';
import { usePremium } from '../hooks/usePremium';
import type { FitnessChallenge } from '../types/database';
import ChallengeCard from '../components/ChallengeCard';
import DiscoverChallengesScreen from './DiscoverChallengesScreen';
import UpgradeModal from '../components/UpgradeModal';
import { C, F } from '../theme';
import { formatChallengeInvite } from '../lib/utils';

type QuickMode = 'together' | 'head-to-head';
type Tab = 'active' | 'upcoming' | 'completed' | 'discover';
const TAB_LABELS: Record<Tab, string> = { active: 'Active', upcoming: 'Upcoming', completed: 'Done', discover: 'Discover' };

type ChallengesNavProp = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList, 'Challenges'>,
  NativeStackNavigationProp<RootStackParamList>
>;

export default function ChallengesScreen() {
  const { profile } = useAuth();
  const navigation = useNavigation<ChallengesNavProp>();
  const { myChallenges, loading, refresh, joinByCode, joinPublic, createChallenge, createCooperativeChallenge } = useFitnessChallenges(profile?.id ?? '');
  const { isPro, isAlphaPro, billingAvailable, offering, purchase, restore, FREE_MAX_CHALLENGES } = usePremium(profile?.id ?? '');
  const [tab, setTab] = useState<Tab>('active');
  const [joinModalOpen, setJoinModalOpen] = useState(false);
  const [code, setCode] = useState('');
  const [joiningCode, setJoiningCode] = useState(false);
  const [upgradeVisible, setUpgradeVisible] = useState(false);

  const [quickModalOpen, setQuickModalOpen] = useState(false);
  const [quickMode, setQuickMode] = useState<QuickMode>('together');
  const [quickName, setQuickName] = useState('');
  const [quickCreating, setQuickCreating] = useState(false);
  const [quickChallenge, setQuickChallenge] = useState<FitnessChallenge | null>(null);
  const [sheetTyping, setSheetTyping] = useState(false);
  const { top } = useSafeAreaInsets();
  // An Android modal gets no usable keyboard events, so the sheet moves to the top while its field is focused.
  const raisedSheet = Platform.OS === 'android' && sheetTyping && { justifyContent: 'flex-start' as const, paddingTop: top };
  useEffect(() => { if (!quickModalOpen && !joinModalOpen) setSheetTyping(false); }, [quickModalOpen, joinModalOpen]);
  const quickChallengeName = quickName.trim() || (quickMode === 'together' ? '7-Day Team Goal' : '7-Day Challenge');

  const activeCount = myChallenges.filter(c => c.created_by === profile?.id && (c.status === 'active' || c.status === 'upcoming')).length;
  const atLimit = !isPro && activeCount >= FREE_MAX_CHALLENGES;

  function handleNewChallenge() {
    if (atLimit) { setUpgradeVisible(true); return; }
    navigation.navigate('CreateChallenge');
  }

  function handleQuickBanner() {
    if (atLimit) { setUpgradeVisible(true); return; }
    setQuickModalOpen(true);
  }

  const filtered = tab === 'discover' ? [] : myChallenges.filter(c => c.status === tab);

  async function handleJoinByCode() {
    if (!code.trim() || joiningCode) return;
    setJoiningCode(true);
    try {
      const { error, challenge } = await joinByCode(code.trim());
      if (error) {
        Alert.alert('Could not join challenge', error);
      } else if (challenge) {
        setJoinModalOpen(false);
        setCode('');
        navigation.navigate('ChallengeDetail', { challengeId: challenge.id, justJoined: true });
      }
    } catch {
      Alert.alert('Could not join challenge', 'Check your connection and try again.');
    } finally {
      setJoiningCode(false);
    }
  }

  async function handleQuickCreate() {
    if (quickCreating) return;
    setQuickCreating(true);
    const today = new Date();
    const start = format(today, 'yyyy-MM-dd');
    try {
      const { error, challenge } = quickMode === 'together'
        ? await createCooperativeChallenge(quickChallengeName, start)
        : await createChallenge({
          name: quickChallengeName,
          description: 'Compete with a friend. Each logged workout is worth one point.',
          start_date: start,
          end_date: format(addDays(today, 6), 'yyyy-MM-dd'),
          scoring_modes: ['workouts'],
          points_per_workout: 1,
          points_per_1000_steps: 1,
          points_per_km: 1,
          points_per_30min: 1,
          custom_scoring: null,
          backlog_days_allowed: 7,
          is_public: false,
          max_participants: 2,
        });
      if (error || !challenge?.invite_code) {
        Alert.alert('Could not create challenge', error ?? 'No invite code was returned.');
      } else {
        setQuickChallenge(challenge);
      }
    } catch {
      Alert.alert('Creation unconfirmed', 'Check your challenges before trying again.');
    } finally {
      setQuickCreating(false);
    }
  }

  async function handleShareCode() {
    if (!quickChallenge?.invite_code) return;
    await Share.share({ message: formatChallengeInvite(quickChallenge.name, quickChallenge.invite_code) });
  }

  function closeQuickModal() {
    setQuickModalOpen(false);
    setQuickMode('together');
    setQuickName('');
    setQuickChallenge(null);
  }

  // The header scrolls with the list, so a small screen at a large font still shows more than one challenge.
  const header = (
    <>
      <View style={s.header}>
        <Text style={s.title} accessibilityRole="header">Challenges</Text>
        <View style={s.headerBtns}>
          <TouchableOpacity style={s.joinBtn} onPress={() => setJoinModalOpen(true)} accessibilityRole="button" accessibilityLabel="Enter invite code">
            <Text style={s.joinBtnText}>Join with code</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.createBtn} onPress={handleNewChallenge} accessibilityRole="button" accessibilityLabel="New challenge">
            <Text style={s.createBtnText}>+ New</Text>
          </TouchableOpacity>
        </View>
      </View>
      <TouchableOpacity style={s.quickBanner} onPress={handleQuickBanner} activeOpacity={0.8} accessibilityRole="button">
        <View style={{ flex: 1 }}>
          <Text style={s.quickBannerTitle}>Challenge a friend</Text>
          <Text style={s.quickBannerSub}>Seven days. Work together or go head-to-head.</Text>
        </View>
        <Text style={s.quickBannerArrow}>→</Text>
      </TouchableOpacity>
      <View style={s.tabs}>
        {(Object.keys(TAB_LABELS) as Tab[]).map(t => (
          <TouchableOpacity key={t} style={[s.tab, tab === t && s.tabActive]} onPress={() => setTab(t)} accessibilityRole="tab" accessibilityState={{ selected: tab === t }}>
            <Text style={[s.tabText, tab === t && s.tabTextActive]}>{TAB_LABELS[t]}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </>
  );

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />

      {tab !== 'discover' ? (
        <FlatList
          ListHeaderComponent={header}
          ListHeaderComponentStyle={s.listHeader}
          data={filtered}
          keyExtractor={c => c.id}
          contentContainerStyle={s.list}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={C.primary} />}
          renderItem={({ item }) => (
            <ChallengeCard
              challenge={item}
              onPress={() => navigation.navigate('ChallengeDetail', { challengeId: item.id })}
            />
          )}
          ListEmptyComponent={
            !loading ? (
              <View style={s.empty}>
                <Text style={s.emptyTitle}>
                  {tab === 'active' ? 'No active challenges' : tab === 'upcoming' ? 'No upcoming challenges' : 'No completed challenges'}
                </Text>
                {tab === 'active' && (
                  <>
                    <Text style={s.emptyText}>Join a public challenge or start your own.</Text>
                    <TouchableOpacity style={[s.emptyBtn, s.emptyPrimary]} onPress={() => setTab('discover')} accessibilityRole="button">
                      <Text style={s.emptyPrimaryText}>Browse challenges</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={s.emptyBtn} onPress={handleNewChallenge} accessibilityRole="button">
                      <Text style={s.emptyBtnText}>Create a challenge</Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            ) : null
          }
        />
      ) : (
        <DiscoverChallengesScreen
          header={header}
          myChallenges={myChallenges}
          joinPublic={joinPublic}
        />
      )}

      {/* Friend challenge */}
      <Modal visible={quickModalOpen} onRequestClose={closeQuickModal} animationType="slide" presentationStyle="pageSheet" transparent>
        <View style={[s.modalOverlay, !quickChallenge && raisedSheet]}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
            <View style={[s.modalSheet, !quickChallenge && raisedSheet && s.modalSheetRaised]}>
              {!(raisedSheet && !quickChallenge) && <View style={s.modalHandle} />}
              {quickChallenge ? (
                <>
                  <Text style={s.modalTitle}>Challenge created</Text>
                  <Text style={s.modalSub}>Share this code with your friend</Text>
                  <View style={s.inviteCodeBox}>
                    <Text style={s.inviteCode} numberOfLines={1} adjustsFontSizeToFit>{quickChallenge.invite_code}</Text>
                  </View>
                  <TouchableOpacity style={s.joinConfirmBtn} onPress={handleShareCode}>
                    <Text style={s.joinConfirmBtnText}>Share invite code</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.cancelBtn} accessibilityRole="button" onPress={() => {
                    closeQuickModal();
                    navigation.navigate('ChallengeDetail', { challengeId: quickChallenge.id, justJoined: true });
                  }}>
                    <Text style={s.cancelBtnText}>View challenge</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Text style={s.modalTitle}>Challenge a friend</Text>
                  <View style={s.quickInfoRow}>
                    {([
                      { mode: 'together', label: 'Together' },
                      { mode: 'head-to-head', label: '1v1' },
                    ] as const).map(({ mode, label }) => (
                      <TouchableOpacity
                        key={mode}
                        style={[s.quickTag, quickMode === mode && s.quickTagActive]}
                        onPress={() => setQuickMode(mode)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: quickMode === mode }}
                      >
                        <Text style={s.quickTagText}>{label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <Text style={s.modalSub}>
                    {quickMode === 'together'
                      ? 'Work together for seven days. Each of you aims for three active days.'
                      : 'Compete for seven days. Each logged workout is worth one point.'}
                  </Text>
                  <TextInput
                    style={s.nameInput}
                    placeholder="Challenge name"
                    placeholderTextColor={C.muted}
                    value={quickName}
                    onChangeText={setQuickName}
                    onFocus={() => setSheetTyping(true)}
                    onBlur={() => setSheetTyping(false)}
                    autoCorrect={false}
                    maxLength={60}
                  />
                  <TouchableOpacity
                    style={[s.joinConfirmBtn, quickCreating && { opacity: 0.5 }]}
                    onPress={handleQuickCreate}
                    disabled={quickCreating}
                  >
                    <Text style={s.joinConfirmBtnText}>{quickCreating ? 'Creating...' : 'Create & get invite code'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={s.cancelBtn} onPress={closeQuickModal}>
                    <Text style={s.cancelBtnText}>Cancel</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      <UpgradeModal
        visible={upgradeVisible}
        onClose={() => setUpgradeVisible(false)}
        offering={offering}
        isAlphaPro={isAlphaPro}
        billingAvailable={billingAvailable}
        onPurchase={purchase}
        onRestore={restore}
        reason={`You can host ${FREE_MAX_CHALLENGES} active or upcoming challenges on the free plan.`}
      />

      <Modal visible={joinModalOpen} onRequestClose={() => setJoinModalOpen(false)} animationType="slide" presentationStyle="pageSheet" transparent>
        <View style={[s.modalOverlay, raisedSheet]}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
            <View style={[s.modalSheet, raisedSheet && s.modalSheetRaised]}>
              {!raisedSheet && <View style={s.modalHandle} />}
              <Text style={s.modalTitle}>Join with a code</Text>
              <Text style={s.modalSub}>Enter the 8- or 12-character invite code.</Text>
              <TextInput
                style={s.codeInput}
                placeholder="AB12CD34"
                placeholderTextColor={C.muted}
                value={code}
                onChangeText={t => setCode(t.toUpperCase())}
                onFocus={() => setSheetTyping(true)}
                onBlur={() => setSheetTyping(false)}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={12}
              />
              <TouchableOpacity
                style={[s.joinConfirmBtn, (!code.trim() || joiningCode) && { opacity: 0.5 }]}
                onPress={handleJoinByCode}
                disabled={!code.trim() || joiningCode}
              >
                <Text style={s.joinConfirmBtnText}>{joiningCode ? 'Joining...' : 'Join challenge'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.cancelBtn} onPress={() => { setJoinModalOpen(false); setCode(''); }}>
                <Text style={s.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center',
    gap: 8, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 16,
  },
  title: { fontSize: 28, fontFamily: F.disp, color: C.text, letterSpacing: -0.8 },
  headerBtns: { flexDirection: 'row', gap: 7 },
  joinBtn: { minHeight: 44, justifyContent: 'center', borderWidth: 1, borderColor: C.borderAlt, borderRadius: 11, paddingHorizontal: 13 },
  joinBtnText: { color: C.text, fontFamily: F.bold, fontSize: 13 },
  createBtn: { minHeight: 44, justifyContent: 'center', backgroundColor: C.primary, borderRadius: 11, paddingHorizontal: 13 },
  createBtnText: { color: C.onPrimary, fontFamily: F.bold, fontSize: 13 },
  // Wraps to a second row when large fonts leave no room, so no tab is ever cut off.
  tabs: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: 20, marginBottom: 14, backgroundColor: C.card, borderRadius: 13, padding: 3, gap: 3 },
  tab: { flexGrow: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, paddingVertical: 8, borderRadius: 10 },
  tabActive: { backgroundColor: C.surface },
  tabText: { fontSize: 13, color: C.muted, fontFamily: F.medium },
  tabTextActive: { color: C.text, fontFamily: F.bold },
  list: { paddingHorizontal: 20, paddingBottom: 32 },
  listHeader: { marginHorizontal: -20 },
  empty: { alignItems: 'flex-start', padding: 17, gap: 4, borderRadius: 15, borderWidth: 1, borderColor: C.border, backgroundColor: C.card },
  emptyTitle: { fontSize: 16, fontFamily: F.bold, color: C.text },
  emptyBtn: { minHeight: 44, justifyContent: 'center', paddingVertical: 8 },
  emptyBtnText: { color: C.primary, fontFamily: F.bold, fontSize: 14 },
  emptyText: { fontSize: 14, color: C.text2, fontFamily: F.ui, marginBottom: 6 },
  emptyPrimary: { alignSelf: 'stretch', alignItems: 'center', backgroundColor: C.primary, borderRadius: 11, paddingHorizontal: 14 },
  emptyPrimaryText: { color: C.onPrimary, fontFamily: F.bold, fontSize: 14 },
  modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  modalSheet: { backgroundColor: C.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, paddingBottom: 40, gap: 12 },
  // Without the handle and top padding the Create button stays clear of the keyboard on a Nexus 5 at font 1.3.
  modalSheetRaised: { borderRadius: 24, marginHorizontal: 8, paddingTop: 12, paddingBottom: 24 },
  modalHandle: { width: 36, height: 4, backgroundColor: C.border, borderRadius: 2, alignSelf: 'center', marginBottom: 8 },
  modalTitle: { fontSize: 20, fontWeight: '800', fontFamily: F.disp, color: C.text },
  modalSub: { fontSize: 14, color: C.muted },
  codeInput: { backgroundColor: C.bg, borderWidth: 1, borderColor: C.border, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, color: C.text, fontSize: 24, fontWeight: '800', fontFamily: F.disp, letterSpacing: 6, textAlign: 'center' },
  joinConfirmBtn: { backgroundColor: C.primary, borderRadius: 14, paddingVertical: 15, alignItems: 'center', marginTop: 4 },
  joinConfirmBtnText: { color: '#000', fontWeight: '800', fontFamily: F.disp, fontSize: 15 },
  cancelBtn: { alignItems: 'center', paddingVertical: 4 },
  cancelBtnText: { color: C.muted, fontSize: 14, fontWeight: '600', fontFamily: F.medium },
  quickBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#2B211C',
    borderWidth: 1, borderColor: '#54382D', borderRadius: 17, padding: 15, marginHorizontal: 20, marginBottom: 14,
  },
  quickBannerTitle: { fontSize: 17, fontFamily: F.bold, color: C.text },
  quickBannerSub: { fontSize: 13, color: C.muted, marginTop: 3, fontFamily: F.ui },
  quickBannerArrow: { fontSize: 22, color: C.primary, fontFamily: F.bold },
  quickInfoRow: { flexDirection: 'row', gap: 8, marginBottom: 4 },
  quickTag: {
    flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center',
    borderWidth: 1, borderColor: C.borderAlt, borderRadius: 9, paddingHorizontal: 10,
  },
  quickTagActive: { borderColor: C.primary, backgroundColor: C.primary + '20' },
  quickTagText: { color: C.text, fontSize: 14, fontFamily: F.bold },
  nameInput: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: C.text,
    fontSize: 16,
    fontWeight: '600',
    fontFamily: F.medium,
  },
  inviteCodeBox: {
    backgroundColor: C.bg,
    borderWidth: 2,
    borderColor: C.primary + '50',
    borderRadius: 14,
    paddingVertical: 20,
    alignItems: 'center',
  },
  inviteCode: {
    fontSize: 32,
    fontWeight: '900',
    fontFamily: F.disp,
    color: C.primary,
    letterSpacing: 6,
  },
});
