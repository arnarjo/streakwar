import React, { useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Alert, ActivityIndicator, Platform, Switch,
  KeyboardAvoidingView, StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useAuth } from '../hooks/useAuth';
import { useFitnessChallenges } from '../hooks/useFitnessChallenges';
import { usePremium } from '../hooks/usePremium';
import UpgradeModal from '../components/UpgradeModal';
import { ProBadge } from '../components/ProBadge';
import { SCORING_MODE_LABELS } from '../types/database';
import type { ScoringMode, RenewalType } from '../types/database';
import { format, addDays } from 'date-fns';
import { C } from '../theme';

const ALL_SCORING_MODES: ScoringMode[] = ['workouts', 'days_active', 'steps', 'distance_km', 'duration_min'];

const CHALLENGE_TEMPLATES: Array<{
  icon: string; label: string; name: string; days: number;
  scoring: ScoringMode[]; pw?: string; ps?: string; pk?: string; pd?: string;
}> = [
  { icon: '💪', label: '30 Days', name: '30 Day Fitness', days: 30, scoring: ['workouts'], pw: '1' },
  { icon: '👟', label: 'Steps', name: 'Step Warriors', days: 14, scoring: ['steps'], ps: '1' },
  { icon: '🏃', label: 'Running', name: 'Run This Week', days: 7, scoring: ['distance_km'], pk: '1' },
  { icon: '🔥', label: 'HIIT', name: 'HIIT Week Blitz', days: 7, scoring: ['duration_min'], pd: '2' },
];
const MAX_PARTICIPANT_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: '5', value: 5 },
  { label: '10', value: 10 },
  { label: '20', value: 20 },
  { label: '50', value: 50 },
  { label: '∞', value: null },
];
const DURATION_PRESETS: Array<{ label: string; days: number | null }> = [
  { label: '1 Week',    days: 7   },
  { label: '2 Weeks',   days: 14  },
  { label: '1 Month',   days: 30  },
  { label: '3 Months',  days: 90  },
  { label: 'Custom',    days: null },
];

type Step = 1 | 2 | 3 | 4;

export default function CreateChallengeScreen() {
  const { profile } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'CreateChallenge'>>();
  const { createChallenge } = useFitnessChallenges(profile?.id ?? '');
  const { isPro, isAlphaPro, billingAvailable, offering, purchase, restore } = usePremium(profile?.id ?? '');

  const [step, setStep] = useState<Step>(1);
  const [saving, setSaving] = useState(false);
  const createPending = useRef(false);
  const [upgradeVisible, setUpgradeVisible] = useState(false);

  // Step 1 – Basics
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [showDescription, setShowDescription] = useState(false);
  const [startDate, setStartDate] = useState(new Date());
  const [endDate, setEndDate] = useState(addDays(new Date(), 29));
  const [showStartPicker, setShowStartPicker] = useState(false);
  const [showEndPicker, setShowEndPicker] = useState(false);
  const [durationPreset, setDurationPreset] = useState<number | null>(30); // days, null = custom

  function applyPreset(days: number | null) {
    setDurationPreset(days);
    if (days !== null) {
      const start = new Date();
      setStartDate(start);
      setEndDate(addDays(start, days - 1));
    }
  }

  // Step 2 – Scoring
  const [scoringModes, setScoringModes] = useState<ScoringMode[]>(['workouts']);
  const [pointsPerWorkout, setPointsPerWorkout] = useState('1');
  const [pointsPer1000Steps, setPointsPer1000Steps] = useState('1');
  const [pointsPerKm, setPointsPerKm] = useState('1');
  const [pointsPer30min, setPointsPer30min] = useState('1');

  function readRate(mode: ScoringMode, raw: string) {
    if (!scoringModes.includes(mode)) return 1;
    const decimal = mode === 'distance_km';
    const text = raw.trim().replace(',', '.');
    const value = Number(text);
    if (!(decimal ? /^(?:\d+(?:\.\d*)?|\.\d+)$/ : /^\d+$/).test(text) ||
        !Number.isFinite(value) || (!decimal && value > 2147483647)) return NaN;
    return value;
  }
  const rates = {
    points_per_workout: readRate('workouts', pointsPerWorkout),
    points_per_1000_steps: readRate('steps', pointsPer1000Steps),
    points_per_km: readRate('distance_km', pointsPerKm),
    points_per_30min: readRate('duration_min', pointsPer30min),
  };

  // Step 3 – Rules
  const [backlogDays, setBacklogDays] = useState('7');
  const [isPublic, setIsPublic] = useState(false);
  const [maxParticipants, setMaxParticipants] = useState<number | null>(20);
  const [renewalType, setRenewalType] = useState<RenewalType>('none');

  function applyTemplate(t: typeof CHALLENGE_TEMPLATES[0]) {
    setName(t.name);
    applyPreset(t.days);
    setScoringModes(t.scoring);
    if (t.pw) setPointsPerWorkout(t.pw);
    if (t.ps) setPointsPer1000Steps(t.ps);
    if (t.pk) setPointsPerKm(t.pk);
    if (t.pd) setPointsPer30min(t.pd);
  }

  function toggleScoring(mode: ScoringMode) {
    setScoringModes(prev =>
      prev.includes(mode) ? prev.filter(m => m !== mode) : [...prev, mode]
    );
  }

  function validateStep1(): boolean {
    if (!name.trim()) { Alert.alert('Error', 'Challenge name is required'); return false; }
    if (endDate <= startDate) { Alert.alert('Error', 'End date must be after start date'); return false; }
    return true;
  }

  function validateStep2(): boolean {
    if (scoringModes.length === 0) { Alert.alert('Error', 'Select at least one scoring mode'); return false; }
    if (Object.values(rates).some(Number.isNaN)) {
      Alert.alert('Check your scoring', 'Enter zero or more points for each selected activity. Only points per km can include a decimal.');
      return false;
    }
    return true;
  }

  function validateStep3(): boolean {
    if (!/^\d+$/.test(backlogDays.trim()) || Number(backlogDays) > 2147483647) {
      Alert.alert('Invalid Backlog', 'Backlog days must be 0 or a positive number.');
      return false;
    }
    return true;
  }

  async function handleCreate() {
    if (createPending.current) return;
    createPending.current = true;
    setSaving(true);
    try {
      const { error, challenge } = await createChallenge({
        name: name.trim(), description: description.trim(),
        start_date: format(startDate, 'yyyy-MM-dd'), end_date: format(endDate, 'yyyy-MM-dd'),
        scoring_modes: scoringModes,
        ...rates,
        custom_scoring: null, backlog_days_allowed: Number(backlogDays),
        is_public: isPublic, max_participants: maxParticipants,
        renewal_type: isPublic ? renewalType : 'none',
      });
      if (error) {
        Alert.alert('Could not create challenge', error);
      } else if (challenge) {
        navigation.goBack();
        navigation.navigate('ChallengeDetail', { challengeId: challenge.id, challengeName: challenge.name, justJoined: true });
      }
    } catch {
      Alert.alert('Creation unconfirmed', 'Check your challenges before trying again.');
    } finally {
      createPending.current = false;
      setSaving(false);
    }
  }

  const stepTitles: Record<Step, string> = {
    1: 'Basics',
    2: 'Scoring',
    3: 'Rules',
    4: 'Review',
  };

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>

        {/* Header */}
        <View style={s.header}>
          <TouchableOpacity style={s.headerAction} accessibilityRole="button" onPress={() => step === 1 ? navigation.goBack() : setStep((step - 1) as Step)}>
            <Text style={s.backText}>{step === 1 ? 'Cancel' : '← Back'}</Text>
          </TouchableOpacity>
          <Text style={s.title}>New Challenge</Text>
          <View style={{ width: 80 }} />
        </View>

        {/* Progress */}
        <View style={s.progressRow}>
          {([1, 2, 3, 4] as Step[]).map(n => (
            <View key={n} style={[s.progressDot, n <= step && s.progressDotActive]}>
              <Text style={[s.progressDotText, n <= step && { color: '#000' }]}>{n}</Text>
            </View>
          ))}
          <View style={s.progressLine} />
        </View>
        <Text style={s.stepLabel}>Step {step}: {stepTitles[step]}</Text>

        <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

          {/* ── Step 1: Basics ── */}
          {step === 1 && (
            <>
              {/* Quick templates */}
              <View style={s.inputGroup}>
                <Text style={s.label}>QUICK SETUP</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {CHALLENGE_TEMPLATES.map(t => (
                    <TouchableOpacity
                      key={t.label}
                      style={s.templateBtn}
                      onPress={() => applyTemplate(t)}
                    >
                      <Text style={s.templateIcon}>{t.icon}</Text>
                      <Text style={s.templateLabel}>{t.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* Duration presets */}
              <View style={s.inputGroup}>
                <Text style={s.label}>DURATION</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {DURATION_PRESETS.map(preset => {
                    const active = preset.days === durationPreset;
                    return (
                      <TouchableOpacity
                        key={String(preset.days)}
                        style={[s.presetBtn, active && s.presetBtnActive]}
                        onPress={() => applyPreset(preset.days)}
                      >
                        <Text style={[s.presetBtnText, active && s.presetBtnTextActive]}>
                          {preset.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                {durationPreset !== null && (
                  <Text style={s.dateSummary}>{format(startDate, 'MMM d')} – {format(endDate, 'MMM d, yyyy')}</Text>
                )}
              </View>

              {durationPreset === null && (
                <>
                  <View style={s.inputGroup}>
                    <Text style={s.label}>START DATE</Text>
                    <TouchableOpacity style={s.dateBtn} onPress={() => setShowStartPicker(!showStartPicker)}>
                      <Text style={s.dateBtnText}>📅 {format(startDate, 'EEEE, MMMM d, yyyy')}</Text>
                    </TouchableOpacity>
                    {showStartPicker && (
                      <DateTimePicker
                        value={startDate}
                        mode="date"
                        display={Platform.OS === 'ios' ? 'inline' : 'default'}
                        onChange={(_, d) => { setShowStartPicker(false); if (d) { setStartDate(d); setDurationPreset(null); if (d >= endDate) setEndDate(addDays(d, 29)); } }}
                      />
                    )}
                  </View>

                  <View style={s.inputGroup}>
                    <Text style={s.label}>END DATE</Text>
                    <TouchableOpacity style={s.dateBtn} onPress={() => setShowEndPicker(!showEndPicker)}>
                      <Text style={s.dateBtnText}>🏁 {format(endDate, 'EEEE, MMMM d, yyyy')}</Text>
                    </TouchableOpacity>
                    {showEndPicker && (
                      <DateTimePicker
                        value={endDate}
                        mode="date"
                        display={Platform.OS === 'ios' ? 'inline' : 'default'}
                        minimumDate={addDays(startDate, 1)}
                        onChange={(_, d) => { setShowEndPicker(false); if (d) { setEndDate(d); setDurationPreset(null); } }}
                      />
                    )}
                  </View>
                </>
              )}

              <View style={s.inputGroup}>
                <Text style={s.label}>CHALLENGE NAME *</Text>
                <TextInput
                  style={s.input}
                  placeholder="e.g. January Fitness Month"
                  placeholderTextColor={C.muted}
                  value={name}
                  onChangeText={setName}
                  maxLength={60}
                />
              </View>

              {showDescription ? (
                <View style={s.inputGroup}>
                  <Text style={s.label}>DESCRIPTION (optional)</Text>
                  <TextInput
                    style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]}
                    placeholder="Describe the challenge..."
                    placeholderTextColor={C.muted}
                    value={description}
                    onChangeText={setDescription}
                    multiline
                    autoFocus={!description}
                  />
                </View>
              ) : (
                <TouchableOpacity style={s.headerAction} accessibilityRole="button" onPress={() => setShowDescription(true)}>
                  <Text style={s.addDescription}>+ Add a description</Text>
                </TouchableOpacity>
              )}
            </>
          )}

          {/* ── Step 2: Scoring ── */}
          {step === 2 && (
            <>
              <Text style={s.label}>SCORING (select one or more)</Text>
              {ALL_SCORING_MODES.map(mode => {
                const active = scoringModes.includes(mode);
                return (
                  <TouchableOpacity
                    key={mode}
                    style={[s.toggleRow, active && s.toggleRowActive]}
                    onPress={() => toggleScoring(mode)}
                    activeOpacity={0.75}
                  >
                    <Text style={s.toggleLabel}>{SCORING_MODE_LABELS[mode]}</Text>
                    <View style={[s.checkbox, active && s.checkboxActive]}>
                      {active && <Text style={s.checkmark}>✓</Text>}
                    </View>
                  </TouchableOpacity>
                );
              })}

              {scoringModes.includes('workouts') && (
                <View style={s.inputGroup}>
                  <Text style={s.label}>POINTS PER WORKOUT</Text>
                  <TextInput accessibilityLabel="Points per workout" style={s.input} value={pointsPerWorkout} onChangeText={setPointsPerWorkout} keyboardType="number-pad" placeholderTextColor={C.muted} />
                </View>
              )}
              {scoringModes.includes('steps') && (
                <View style={s.inputGroup}>
                  <Text style={s.label}>POINTS PER 1,000 STEPS</Text>
                  <TextInput accessibilityLabel="Points per 1,000 steps" style={s.input} value={pointsPer1000Steps} onChangeText={setPointsPer1000Steps} keyboardType="number-pad" placeholderTextColor={C.muted} />
                </View>
              )}
              {scoringModes.includes('distance_km') && (
                <View style={s.inputGroup}>
                  <Text style={s.label}>POINTS PER KM</Text>
                  <TextInput accessibilityLabel="Points per km" style={s.input} value={pointsPerKm} onChangeText={setPointsPerKm} keyboardType="decimal-pad" placeholderTextColor={C.muted} />
                </View>
              )}
              {scoringModes.includes('duration_min') && (
                <View style={s.inputGroup}>
                  <Text style={s.label}>POINTS PER 30 MINUTES</Text>
                  <TextInput accessibilityLabel="Points per 30 minutes" style={s.input} value={pointsPer30min} onChangeText={setPointsPer30min} keyboardType="number-pad" placeholderTextColor={C.muted} />
                </View>
              )}
            </>
          )}

          {/* ── Step 3: Rules ── */}
          {step === 3 && (
            <>
              <View style={s.inputGroup}>
                <Text style={s.label}>BACKLOG (days)</Text>
                <TextInput
                  style={s.input}
                  value={backlogDays}
                  onChangeText={setBacklogDays}
                  keyboardType="number-pad"
                  placeholder="7"
                  placeholderTextColor={C.muted}
                />
                <Text style={s.hint}>How many days back can workouts be logged?</Text>
              </View>

              <TouchableOpacity
                style={s.switchRow}
                activeOpacity={isPro ? 1 : 0.75}
                onPress={!isPro ? () => setUpgradeVisible(true) : undefined}
              >
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={s.switchLabel}>Open to everyone?</Text>
                    {!isPro && (
                      <ProBadge />
                    )}
                  </View>
                  <Text style={s.switchHint}>Visible in Discover under Community challenges</Text>
                </View>
                <Switch
                  value={isPublic}
                  onValueChange={v => { if (!isPro) { setUpgradeVisible(true); return; } setIsPublic(v); if (!v) setRenewalType('none'); }}
                  trackColor={{ false: C.muted, true: C.primary }}
                  thumbColor="#fff"
                  disabled={!isPro}
                  accessibilityRole="switch"
                  accessibilityLabel="Open to everyone"
                  accessibilityState={{ checked: isPublic, disabled: !isPro }}
                />
              </TouchableOpacity>

              {/* Recurring — only for public challenges */}
              {isPublic && (
                <View style={s.inputGroup}>
                  <Text style={s.label}>AUTO-RENEW?</Text>
                  <Text style={s.hint}>A new challenge starts immediately when this one ends</Text>
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                    {([
                      { value: 'none',    label: 'No' },
                      { value: 'weekly',  label: '🔥 Weekly' },
                      { value: 'monthly', label: '🏆 Monthly' },
                    ] as Array<{ value: RenewalType; label: string }>).map(opt => (
                      <TouchableOpacity
                        key={opt.value}
                        style={[s.presetBtn, renewalType === opt.value && s.presetBtnActive, { flex: 1 }]}
                        onPress={() => setRenewalType(opt.value)}
                      >
                        <Text style={[s.presetBtnText, renewalType === opt.value && s.presetBtnTextActive, { textAlign: 'center' }]}>
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* Max participants */}
              <View style={s.formRow}>
                <Text style={s.formLabel}>Max participants</Text>
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                  {MAX_PARTICIPANT_OPTIONS.map(opt => {
                    const needsPro = opt.value === null && !isPro;
                    return (
                      <TouchableOpacity
                        key={String(opt.value)}
                        style={[s.maxBtn, maxParticipants === opt.value && s.maxBtnActive]}
                        onPress={() => { if (needsPro) { setUpgradeVisible(true); return; } setMaxParticipants(opt.value); }}
                      >
                        <Text style={[s.maxBtnText, maxParticipants === opt.value && s.maxBtnTextActive]}>
                          {opt.label}{needsPro ? ' ⚡' : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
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
                reason="Public challenges and unlimited group size are available with Pro."
              />
            </>
          )}

          {/* ── Step 4: Review ── */}
          {step === 4 && (
            <>
              <View style={s.summaryCard}>
                <Text style={s.summaryTitle}>{name}</Text>
                {description ? <Text style={s.summaryDesc}>{description}</Text> : null}
              </View>

              {[
                { label: 'Duration', value: `${format(startDate, 'MMM d')} – ${format(endDate, 'MMM d, yyyy')}` },
                { label: 'Scoring', value: scoringModes.map(m => SCORING_MODE_LABELS[m]).join('\n') },
                { label: 'Backlog', value: `${backlogDays} days` },
                { label: 'Visibility', value: isPublic ? 'Public' : 'Invite only' },
                { label: 'Max participants', value: maxParticipants == null ? 'Unlimited' : String(maxParticipants) },
                ...(isPublic && renewalType !== 'none' ? [{ label: 'Auto-renewal', value: renewalType === 'weekly' ? '🔥 Weekly' : '🏆 Monthly' }] : []),
              ].map(({ label, value }) => (
                <View key={label} style={s.summaryRow}>
                  <Text style={s.summaryLabel}>{label}</Text>
                  <Text style={s.summaryValue}>{value}</Text>
                </View>
              ))}

              <TouchableOpacity
                style={[s.createBtn, saving && { opacity: 0.5 }]}
                onPress={handleCreate}
                disabled={saving}
                activeOpacity={0.85}
              >
                {saving
                  ? <ActivityIndicator color="#000" />
                  : <Text style={s.createBtnText}>Create challenge 🚀</Text>
                }
              </TouchableOpacity>
            </>
          )}

          {/* Next button for steps 1-3 */}
          {step < 4 && (
            <TouchableOpacity
              style={s.nextBtn}
              onPress={() => {
                if (step === 1 && !validateStep1()) return;
                if (step === 2 && !validateStep2()) return;
                if (step === 3 && !validateStep3()) return;
                setStep((step + 1) as Step);
              }}
              activeOpacity={0.85}
            >
              <Text style={s.nextBtnText}>Next →</Text>
            </TouchableOpacity>
          )}

        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  headerAction: { minWidth: 80, minHeight: 48, justifyContent: 'center' },
  addDescription: { color: C.text, fontSize: 14, fontWeight: '700' },
  backText: { color: C.muted, fontSize: 14, fontWeight: '600' },
  title: { fontSize: 17, fontWeight: '800', color: C.text },

  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingVertical: 16,
    position: 'relative',
  },
  progressLine: {
    position: 'absolute',
    left: '15%',
    right: '15%',
    height: 1,
    backgroundColor: C.border,
    zIndex: -1,
  },
  progressDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  progressDotActive: { backgroundColor: C.primary, borderColor: C.primary },
  progressDotText: { fontSize: 12, fontWeight: '800', color: C.muted },
  stepLabel: {
    textAlign: 'center',
    fontSize: 13,
    color: C.muted,
    fontWeight: '600',
    marginBottom: 4,
  },

  scroll: { padding: 20, paddingBottom: 60 },
  inputGroup: { marginBottom: 18 },
  templateBtn: {
    flexGrow: 1, backgroundColor: C.card, borderWidth: 1, borderColor: C.border,
    borderRadius: 12, paddingVertical: 10, paddingHorizontal: 8, alignItems: 'center', gap: 4,
  },
  templateIcon: { fontSize: 20 },
  templateLabel: { fontSize: 11, fontWeight: '700', color: C.muted, letterSpacing: 0.5 },
  label: { fontSize: 11, fontWeight: '700', color: C.muted, letterSpacing: 1.5, marginBottom: 8 },
  dateSummary: { fontSize: 14, color: C.text2, marginTop: 10 },
  hint: { fontSize: 12, color: C.muted, marginTop: 5 },
  input: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
    color: C.text,
    fontSize: 15,
  },
  dateBtn: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  dateBtnText: { color: C.text, fontSize: 14, fontWeight: '600' },

  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
    marginBottom: 8,
  },
  toggleRowActive: { borderColor: C.primary + '50', backgroundColor: C.primary + '10' },
  toggleLabel: { fontSize: 14, color: C.text, fontWeight: '600', flex: 1 },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: C.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxActive: { backgroundColor: C.primary, borderColor: C.primary },
  checkmark: { color: '#000', fontSize: 13, fontWeight: '900' },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
    marginBottom: 8,
  },
  switchLabel: { fontSize: 14, color: C.text, fontWeight: '600' },
  switchHint: { fontSize: 11, color: C.muted, marginTop: 2 },

  formRow: { marginBottom: 16 },
  formLabel: { fontSize: 12, fontWeight: '700', color: C.muted, letterSpacing: 1, marginBottom: 10 },
  maxBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', backgroundColor: 'rgba(255,255,255,0.04)' },
  maxBtnActive: { borderColor: C.primary, backgroundColor: C.primary + '18' },
  maxBtnText: { fontSize: 13, fontWeight: '700', color: C.muted },
  maxBtnTextActive: { color: C.primary },

  presetBtn: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', backgroundColor: 'rgba(255,255,255,0.04)' },
  presetBtnActive: { borderColor: C.primary, backgroundColor: C.primary + '18' },
  presetBtnText: { fontSize: 13, fontWeight: '700', color: C.muted },
  presetBtnTextActive: { color: C.primary },

  summaryCard: {
    backgroundColor: C.primary + '12',
    borderWidth: 1,
    borderColor: C.primary + '30',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    gap: 6,
  },
  summaryTitle: { fontSize: 20, fontWeight: '800', color: C.text },
  summaryDesc: { fontSize: 14, color: C.muted, lineHeight: 20 },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: C.card,
    borderRadius: 10,
    padding: 12,
    marginBottom: 6,
    gap: 12,
  },
  summaryLabel: { fontSize: 12, color: C.muted, fontWeight: '600' },
  summaryValue: { fontSize: 13, color: C.text, fontWeight: '600', flex: 1, textAlign: 'right' },

  nextBtn: {
    backgroundColor: C.primary,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 20,
  },
  nextBtnText: { color: '#000', fontSize: 16, fontWeight: '800', letterSpacing: 0.2 },
  createBtn: {
    backgroundColor: C.primary,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 20,
  },
  createBtnText: { color: '#000', fontSize: 16, fontWeight: '800', letterSpacing: 0.2 },
});
