import React, { useState, useRef, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Alert, Image, ActivityIndicator, Platform,
  KeyboardAvoidingView, StatusBar, Animated,
} from 'react-native';

import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../navigation/RootNavigator';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useAuth } from '../hooks/useAuth';
import { useWorkoutFeed } from '../hooks/useWorkoutFeed';
import { useFitnessChallenges } from '../hooks/useFitnessChallenges';
import { ACTIVITY_LABELS, ACTIVITY_OPTIONS } from '../types/database';
import type { ActivityType } from '../types/database';
import { scheduleStreakReminder } from '../lib/streakNotification';
import { useStreaks } from '../hooks/useStreaks';
import { useKeyboardInset } from '../hooks/useKeyboardInset';
import { format, parseISO } from 'date-fns';
import { C, F, a } from '../theme';
import { countWorkoutsInChallenge } from '../lib/workoutFeed';
import { cooperativeCheckInMessage, countCooperativeWorkouts, fetchCooperativeProgress } from '../lib/cooperativeChallenge';
import { STREAK_STEP_GOAL, STREAK_WORKOUT_MINUTES } from '../lib/dailyStreak';
import { toLocalDate } from '../lib/dateUtils';
import { calculatePoints, formatPts } from '../lib/utils';

let HapticsModule: any = null;
try { HapticsModule = require('expo-haptics'); } catch {}

function parseWorkoutNumber(input: string, whole = false): number | null {
  const text = input.trim();
  if (!text) return null;
  const pattern = whole ? /^\d+$/ : /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;
  if (!pattern.test(text)) return NaN;
  const number = Number(text.replace(',', '.'));
  return Number.isFinite(number) && (!whole || Number.isSafeInteger(number)) ? number : NaN;
}

export default function LogWorkoutScreen() {
  const { profile, refreshProfile } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'LogWorkout'>>();
  const route = useRoute<RouteProp<RootStackParamList, 'LogWorkout'>>();
  const preselectedChallengeId = route.params?.challengeId;
  const editWorkout = route.params?.editWorkout;
  const isEditMode = !!editWorkout;

  const { logWorkout, updateWorkout, pickMedia } = useWorkoutFeed(profile?.id ?? '', { live: false });
  const { myChallenges } = useFitnessChallenges(profile?.id ?? '');
  const { streak, refreshStreak } = useStreaks(profile?.id ?? '');
  const keyboardOpen = useKeyboardInset() > 0;

  const [activityType, setActivityType] = useState<ActivityType | null>(editWorkout?.activity_type ?? null);
  const [duration, setDuration] = useState(editWorkout?.duration_minutes != null ? String(editWorkout.duration_minutes) : '');
  const [distance, setDistance] = useState(editWorkout?.distance_km != null ? String(editWorkout.distance_km) : '');
  const [calories, setCalories] = useState(editWorkout?.calories != null ? String(editWorkout.calories) : '');
  const [steps, setSteps] = useState(editWorkout?.steps != null ? String(editWorkout.steps) : '');
  const [caption, setCaption] = useState(editWorkout?.caption ?? '');
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const first = editWorkout?.challenge_id ?? preselectedChallengeId;
    return first ? [first] : [];
  });
  const [workoutDate, setWorkoutDate] = useState(
    editWorkout?.workout_date ? parseISO(editWorkout.workout_date) : new Date()
  );
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [mediaUri, setMediaUri] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const saveInFlight = useRef(false);
  const [showDetails, setShowDetails] = useState(isEditMode);
  const [showSuccess, setShowSuccess] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [streakReceipt, setStreakReceipt] = useState('');
  const successScale = useRef(new Animated.Value(0)).current;
  const successOpacity = useRef(new Animated.Value(0)).current;

  // Timer
  const [timerRunning, setTimerRunning] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) clearInterval(timerRef.current);
  }, []);

  function toggleTimer() {
    if (timerRunning) {
      clearInterval(timerRef.current!);
      setTimerRunning(false);
    } else {
      timerRef.current = setInterval(() => setTimerSeconds(s => s + 1), 1000);
      setTimerRunning(true);
    }
  }

  function useTimerDuration() {
    const mins = Math.max(1, Math.round(timerSeconds / 60));
    setDuration(String(mins));
    clearInterval(timerRef.current!);
    setTimerRunning(false);
    setTimerSeconds(0);
  }

  const timerDisplay = `${String(Math.floor(timerSeconds / 60)).padStart(2, '0')}:${String(timerSeconds % 60).padStart(2, '0')}`;

  const activeChallenges = myChallenges.filter(c => c.status === 'active' || c.id === preselectedChallengeId);
  // The workout itself, with its note and photo, goes to one challenge. The team challenge comes first: it has the receipt.
  const selectedChallengeId = selectedIds.find(id => myChallenges.some(c => c.id === id && c.cooperative_goal_days)) ?? selectedIds[0] ?? null;
  const selectedChallenge = myChallenges.find(c => c.id === selectedChallengeId);
  const otherChallenges = myChallenges.filter(c => c.id !== selectedChallengeId && selectedIds.includes(c.id));
  const originalChallengeSelected = !!selectedChallengeId && selectedChallengeId === preselectedChallengeId;
  const cooperativeGoal = selectedChallenge?.cooperative_goal_days ??
    (originalChallengeSelected ? route.params?.cooperativeGoal : undefined);
  const challengeName = selectedChallenge?.name ??
    (originalChallengeSelected ? route.params?.challengeName : undefined);
  const destinationName = challengeName ?? (cooperativeGoal ? 'Together' : 'Selected challenge');
  const challengeDates = selectedChallenge
    ? { start: selectedChallenge.start_date, end: selectedChallenge.end_date }
    : originalChallengeSelected ? route.params?.challengeDates : undefined;

  const workoutDateStr = toLocalDate(workoutDate);
  const today = toLocalDate(new Date());
  const isToday = workoutDateStr === today;
  const streakSecured = streak?.last_active_date === today;
  const durationVal = parseWorkoutNumber(duration);
  const stepsVal = parseWorkoutNumber(steps, true);
  const distanceVal = parseWorkoutNumber(distance);
  // Every saved workout earns a base point, so an empty one must not be saved.
  const missing = !activityType ? 'Choose an activity to save.'
    : durationVal === null && stepsVal === null && distanceVal === null ? 'Add duration, steps or distance to save.'
    : '';
  const walking = activityType === 'walk' || activityType === 'ganga';
  const timeCounts = activityType !== 'ganga' && (durationVal ?? 0) >= STREAK_WORKOUT_MINUTES;
  const stepsCount = walking && (stepsVal ?? 0) >= STREAK_STEP_GOAL;
  const qualifies = activityType !== null && (timeCounts || stepsCount);
  const formattedStepGoal = STREAK_STEP_GOAL.toLocaleString('en-US');
  const showRemaining = isToday && !streakSecured && !qualifies;
  const minutesRemaining = showRemaining && activityType !== 'ganga' && durationVal !== null && durationVal > 0 && !timeCounts
    ? Math.max(0.01, Number((STREAK_WORKOUT_MINUTES - durationVal).toFixed(2))) : 0;
  const stepsRemaining = showRemaining && walking && stepsVal !== null && stepsVal > 0 ? STREAK_STEP_GOAL - stepsVal : 0;
  const streakPreview = !isToday ? `This workout is dated ${format(workoutDate, 'MMM d')}.`
    : streakSecured ? 'Your streak is already secured for today.'
    : qualifies ? 'This workout qualifies for today’s streak.'
    : activityType === 'ganga' ? `Enter ${formattedStepGoal} steps to qualify.`
    : walking || !activityType ? `Log ${STREAK_WORKOUT_MINUTES} minutes or ${formattedStepGoal} walking steps to qualify.`
    : `Log at least ${STREAK_WORKOUT_MINUTES} minutes to qualify. The step goal uses walking totals.`;

  function revealSuccess() {
    HapticsModule?.notificationAsync?.(HapticsModule?.NotificationFeedbackType?.Success)?.catch?.(() => {});
    setShowSuccess(true);
    Animated.parallel([
      Animated.spring(successScale, { toValue: 1, useNativeDriver: true, tension: 100, friction: 8 }),
      Animated.timing(successOpacity, { toValue: 1, duration: 200, useNativeDriver: true }),
    ]).start();
  }

  async function handlePickMedia() {
    try {
      const uri = await pickMedia();
      if (uri) setMediaUri(uri);
    } catch {
      Alert.alert('Photo library unavailable', 'You can try again or save this workout without a photo.');
    }
  }

  // The workout is already saved here, so a failure offers a retry instead of failing the save.
  async function countInOtherChallenges(id: string): Promise<void> {
    const results = await Promise.allSettled(otherChallenges.map(c => countWorkoutsInChallenge([id], c.id)));
    const failed = otherChallenges.filter((_, i) => results[i].status === 'rejected').map(c => c.name);
    if (!failed.length) return;
    Alert.alert('Workout saved, but not counted everywhere', `It does not count in ${failed.join(', ')} yet.`, [
      { text: 'Not now', style: 'cancel' },
      { text: 'Try again', onPress: () => countInOtherChallenges(id) },
    ]);
  }

  async function handleSave() {
    if (!profile?.id || !activityType || missing || saveInFlight.current) return;

    const caloriesVal = parseWorkoutNumber(calories, true);

    if (durationVal !== null && (isNaN(durationVal) || durationVal <= 0)) {
      Alert.alert('Invalid Input', 'Duration must be a positive number.');
      return;
    }
    if (distanceVal !== null && (isNaN(distanceVal) || distanceVal <= 0)) {
      Alert.alert('Invalid Input', 'Distance must be a positive number.');
      return;
    }
    if (caloriesVal !== null && (isNaN(caloriesVal) || caloriesVal <= 0)) {
      Alert.alert('Invalid Input', 'Calories must be a positive whole number.');
      return;
    }
    if (stepsVal !== null && (isNaN(stepsVal) || stepsVal <= 0)) {
      Alert.alert('Invalid Input', 'Steps must be a positive whole number.');
      return;
    }

    const dateRanges = otherChallenges.map(c => ({ start: c.start_date, end: c.end_date }));
    if (cooperativeGoal && challengeDates) dateRanges.push(challengeDates);
    if (dateRanges.some(range => workoutDateStr < range.start || workoutDateStr > range.end)) {
      Alert.alert('Workout date is outside the challenge', otherChallenges.length
        ? 'Choose a date during every challenge you selected.' : 'Choose a date during this challenge.');
      return;
    }

    saveInFlight.current = true;
    setSaving(true);
    let error: string | null;
    let unconfirmed = false;

    try {
      if (isEditMode && editWorkout) {
        ({ error } = await updateWorkout(editWorkout.id, {
          activity_type: activityType,
          duration_minutes: durationVal,
          distance_km: distanceVal,
          calories: caloriesVal,
          steps: stepsVal,
          caption,
          workout_date: workoutDateStr,
        }));
      } else {
        const result = await logWorkout({
          activity_type: activityType,
          duration_minutes: durationVal,
          distance_km: distanceVal,
          calories: caloriesVal,
          steps: stepsVal,
          caption,
          challenge_id: selectedChallengeId,
          workout_date: workoutDateStr,
          source: 'manual',
          imageUri: mediaUri ?? undefined,
          ...(cooperativeGoal ? { cooperative: true } : {}),
        });
        error = result.error;
        unconfirmed = !!result.unconfirmed;
        setAwaitingConfirmation(unconfirmed);
        if (result.id) await countInOtherChallenges(result.id);
      }
    } catch {
      error = 'Could not save your workout. Check your connection and try again.';
    }

    if (error) {
      saveInFlight.current = false;
      setSaving(false);
      if (!unconfirmed) Alert.alert('Workout could not be saved', error);
    } else {
      setSaving(false);
      const firstName = profile?.full_name?.split(' ')[0] ?? profile?.username;
      // A shorter workout can count for a challenge while the streak still needs attention.
      scheduleStreakReminder(
        profile.id,
        streak?.current_streak ?? 0,
        isToday && qualifies ? today : (streak?.last_active_date ?? null),
        firstName
      ).catch(() => {});
      void refreshProfile();
      void refreshStreak().catch(() => {}); // The receipt shows the day count once the database confirms it.
      setStreakReceipt(!isToday || streakSecured ? '' : qualifies
        ? 'This workout meets today’s streak goal.'
        : 'Today’s streak goal is still open.');
      setSuccessMessage(cooperativeGoal ? 'Checking your team progress…' : '');
      revealSuccess();
      if (cooperativeGoal && selectedChallengeId) {
        void Promise.all([
          fetchCooperativeProgress(selectedChallengeId),
          countCooperativeWorkouts(selectedChallengeId, profile.id, workoutDateStr).catch(() => null),
        ])
          .then(([players, workoutsThatDay]) => {
            const player = players.find(person => person.user_id === profile.id);
            if (!player?.active_days || workoutsThatDay === 0) {
              setSuccessMessage('Your team progress is not available yet.');
              return;
            }
            const summary = cooperativeCheckInMessage(player, cooperativeGoal);
            setSuccessMessage(!isEditMode && workoutsThatDay !== null && workoutsThatDay > 1
              ? `This date already counted. ${summary}`
              : summary);
          })
          .catch(() => setSuccessMessage('Your team progress is not available yet.'));
      }
    }
  }

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={s.form}
        accessibilityElementsHidden={showSuccess}
        importantForAccessibility={showSuccess ? 'no-hide-descendants' : 'auto'}
      >

        {/* Header */}
        <View style={s.header}>
          <TouchableOpacity style={s.headerAction} onPress={() => navigation.goBack()} accessibilityRole="button">
            <Text style={s.cancelText}>Cancel</Text>
          </TouchableOpacity>
          <Text style={s.title} accessibilityRole="header">{isEditMode ? 'Edit workout' : 'Log workout'}</Text>
        </View>

        {awaitingConfirmation ? (
          <View style={[s.form, s.scroll]}>
            <Text style={s.destinationTitle} accessibilityRole="header">Checking your workout</Text>
            <Text style={s.destinationNote} accessibilityLiveRegion="polite">
              Your workout may already be saved. Retry when connected to confirm it.
            </Text>
          </View>
        ) : (
        <ScrollView contentContainerStyle={s.scroll} pointerEvents={saving ? 'none' : 'auto'} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">

          {!!selectedChallengeId && (
            <View style={s.destination}>
              <Text style={s.destinationTitle}>
                {[destinationName, ...otherChallenges.map(c => c.name)].join(' + ')}
              </Text>
              <Text style={s.destinationNote}>
                {otherChallenges.length
                  ? `${[selectedChallenge, ...otherChallenges].some(c => c?.is_public) ? 'Visible in a public challenge. ' : ''}Counts in each one. A note or photo is shared only in ${destinationName}.`
                  : cooperativeGoal
                  ? 'Shared with this challenge. Each date counts once.'
                  : selectedChallenge?.is_public ? 'This workout is visible in a public challenge.' : 'This workout is shared with the challenge.'}
              </Text>
            </View>
          )}

          {/* Activity type picker */}
          <Text style={s.sectionLabel}>ACTIVITY TYPE</Text>
          <View style={s.activityGrid}>
            {ACTIVITY_OPTIONS.map(type => {
              const label = ACTIVITY_LABELS[type];
              const emoji = label.split(' ')[0];
              const name = label.split(' ').slice(1).join(' ');
              const active = activityType === type;
              return (
                <TouchableOpacity
                  key={type}
                  style={[s.activityBtn, active && s.activityBtnActive]}
                  onPress={() => setActivityType(type)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  activeOpacity={0.7}
                >
                  <Text style={s.activityEmoji}>{emoji}</Text>
                  <Text style={[s.activityName, active && { color: C.primary }]}>{name}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={s.streakFields}>
            <Text style={s.streakHeading} accessibilityRole="header">Today’s streak</Text>
            <Text style={[s.streakHint, isToday && (qualifies || streakSecured) && s.streakReady]} accessibilityLiveRegion="polite">
              {streakPreview}
            </Text>
            <View style={s.statsGrid}>
              <View style={s.statCard}>
                <Text style={s.statCardLabel}>Duration (min)</Text>
                <TextInput style={s.statCardField} accessibilityLabel="Duration in minutes"
                  placeholder="0" placeholderTextColor={C.muted} value={duration} onChangeText={setDuration}
                  keyboardType="decimal-pad" />
                {minutesRemaining > 0 && <Text style={s.streakRemaining}>{minutesRemaining} min to go</Text>}
              </View>
              <View style={s.statCard}>
                <Text style={s.statCardLabel}>Steps</Text>
                <TextInput style={s.statCardField} accessibilityLabel="Steps"
                  placeholder="0" placeholderTextColor={C.muted} value={steps} onChangeText={setSteps}
                  keyboardType="number-pad" />
                {stepsRemaining > 0 && <Text style={s.streakRemaining}>
                  {stepsRemaining.toLocaleString('en-US')} {stepsRemaining === 1 ? 'step' : 'steps'} to go
                </Text>}
              </View>
            </View>
          </View>

          {/* Challenge selector */}
          {!isEditMode && (activeChallenges.length > 0 || !!selectedChallengeId) && (
            <>
              <Text style={s.sectionLabel}>{activeChallenges.length > 1 ? 'WHERE TO LOG (ONE OR MORE)' : 'WHERE TO LOG'}</Text>
              <View style={s.challengeList}>
                {!!selectedChallengeId && !selectedChallenge && (
                  <View style={[s.challengeChip, s.challengeChipActive]}>
                    <Text style={[s.challengeChipText, { color: C.primary }]}>
                      {destinationName}
                    </Text>
                  </View>
                )}
                <TouchableOpacity
                  style={[s.challengeChip, !selectedChallengeId && s.challengeChipActive]}
                  onPress={() => setSelectedIds([])}
                  accessibilityRole="button"
                  accessibilityState={{ selected: !selectedChallengeId }}
                >
                  <Text style={[s.challengeChipText, !selectedChallengeId && { color: C.primary }]}>Personal workout</Text>
                </TouchableOpacity>
                {activeChallenges.map(c => (
                  <TouchableOpacity
                    key={c.id}
                    style={[s.challengeChip, selectedIds.includes(c.id) && s.challengeChipActive]}
                    onPress={() => setSelectedIds(ids => ids.includes(c.id) ? ids.filter(id => id !== c.id) : [...ids, c.id])}
                    accessibilityRole="button"
                    accessibilityState={{ selected: selectedIds.includes(c.id) }}
                  >
                    <Text
                      style={[s.challengeChipText, selectedIds.includes(c.id) && { color: C.primary }]}
                      numberOfLines={1}
                    >
                      {c.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}

          <TouchableOpacity style={s.detailsToggle} accessibilityRole="button" accessibilityState={{ expanded: showDetails }} onPress={() => setShowDetails(previous => !previous)}>
            <Text style={s.detailsToggleText}>{showDetails ? 'Hide details' : 'Add details or a photo'}</Text>
          </TouchableOpacity>
          {showDetails && (
            <>
              {/* Timer */}
              {!isEditMode && (
                <>
                  <Text style={s.sectionLabel}>WORKOUT TIMER</Text>
                  <View style={s.timerCard}>
                    <Text style={s.timerDisplay}>{timerDisplay}</Text>
                    <View style={s.timerBtns}>
                      <TouchableOpacity
                        style={[s.timerBtn, timerRunning && s.timerBtnActive]}
                        onPress={toggleTimer}
                      >
                        <Text style={s.timerBtnText}>{timerRunning ? '⏸ Pause' : timerSeconds > 0 ? '▶ Resume' : '▶ Start'}</Text>
                      </TouchableOpacity>
                      {timerSeconds > 0 && !timerRunning && (
                        <TouchableOpacity style={s.timerUseBtn} onPress={useTimerDuration}>
                          <Text style={s.timerUseBtnText}>Use time →</Text>
                        </TouchableOpacity>
                      )}
                      {timerSeconds > 0 && (
                        <TouchableOpacity onPress={() => { clearInterval(timerRef.current!); setTimerRunning(false); setTimerSeconds(0); }}>
                          <Text style={s.timerResetText}>Reset</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                </>
              )}

              {/* Stats */}
              <Text style={s.sectionLabel}>STATS (optional)</Text>
              <View style={s.statsGrid}>
                <View style={s.statCard}>
                  <View style={s.statCardHeader}>
                    <Text style={s.statCardEmoji}>📍</Text>
                    <Text style={s.statCardLabel}>Distance (km)</Text>
                  </View>
                  <TextInput
                    style={s.statCardField}
                    placeholder="5.0"
                    placeholderTextColor={C.muted}
                    value={distance}
                    onChangeText={setDistance}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View style={s.statCard}>
                  <View style={s.statCardHeader}>
                    <Text style={s.statCardEmoji}>🔥</Text>
                    <Text style={s.statCardLabel}>Calories</Text>
                  </View>
                  <TextInput
                    style={s.statCardField}
                    placeholder="300"
                    placeholderTextColor={C.muted}
                    value={calories}
                    onChangeText={setCalories}
                    keyboardType="number-pad"
                  />
                </View>
              </View>

              {/* Date */}
              <Text style={s.sectionLabel}>DATE</Text>
              <View style={s.dateChipRow}>
                {(() => {
                  const today = new Date();
                  const yesterday = new Date(today);
                  yesterday.setDate(yesterday.getDate() - 1);
                  const isToday = format(workoutDate, 'yyyy-MM-dd') === format(today, 'yyyy-MM-dd');
                  const isYesterday = format(workoutDate, 'yyyy-MM-dd') === format(yesterday, 'yyyy-MM-dd');
                  const isCustom = !isToday && !isYesterday;
                  return (
                    <>
                      <TouchableOpacity
                        style={[s.dateChip, isToday && s.dateChipActive]}
                        onPress={() => { setWorkoutDate(today); setShowDatePicker(false); }}
                      >
                        <Text style={[s.dateChipText, isToday && s.dateChipTextActive]}>Today</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[s.dateChip, isYesterday && s.dateChipActive]}
                        onPress={() => { setWorkoutDate(yesterday); setShowDatePicker(false); }}
                      >
                        <Text style={[s.dateChipText, isYesterday && s.dateChipTextActive]}>Yesterday</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[s.dateChip, isCustom && s.dateChipActive]}
                        onPress={() => setShowDatePicker(!showDatePicker)}
                      >
                        <Text style={[s.dateChipText, isCustom && s.dateChipTextActive]}>
                          {isCustom ? format(workoutDate, 'MMM d') : 'Pick date'}
                        </Text>
                      </TouchableOpacity>
                    </>
                  );
                })()}
              </View>
              {showDatePicker && (
                <DateTimePicker
                  value={workoutDate}
                  mode="date"
                  display={Platform.OS === 'ios' ? 'inline' : 'default'}
                  maximumDate={new Date()}
                  onChange={(_, date) => {
                    setShowDatePicker(Platform.OS === 'ios');
                    if (date) setWorkoutDate(date);
                  }}
                  style={{ backgroundColor: C.card }}
                />
              )}

              {!isEditMode && (
                <>
                  {/* Photo */}
                  <Text style={s.sectionLabel}>PHOTO (optional)</Text>
                  <TouchableOpacity style={s.mediaPicker} onPress={handlePickMedia} activeOpacity={0.8}
                    accessibilityRole="button" accessibilityLabel={mediaUri ? 'Change photo' : 'Add a photo'}>
                    {mediaUri ? (
                      <Image source={{ uri: mediaUri }} style={s.mediaPreview} resizeMode="cover" />
                    ) : (
                      <View style={s.mediaPlaceholder}>
                        <Text style={s.mediaIcon}>📷</Text>
                        <Text style={s.mediaText}>Add a photo</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                  {mediaUri && (
                    <TouchableOpacity style={s.removeMedia} onPress={() => setMediaUri(null)}>
                      <Text style={s.removeMediaText}>Remove photo</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              {/* Caption */}
              <Text style={s.sectionLabel}>CAPTION (optional)</Text>
              <TextInput
                style={s.captionInput}
                placeholder="Describe your workout..."
                placeholderTextColor={C.muted}
                value={caption}
                onChangeText={setCaption}
                multiline
                numberOfLines={3}
              />

            </>
          )}

        </ScrollView>)}
        <View style={s.footer}>
          {/* Above an open keyboard this line would cover the field being filled in. */}
          {!!missing && !keyboardOpen && <Text style={s.destinationNote} accessibilityLiveRegion="polite">{missing}</Text>}
          <TouchableOpacity
            style={[s.saveBigBtn, (saving || !!missing) && { opacity: 0.5 }]}
            onPress={handleSave}
            disabled={saving || !!missing}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityState={{ disabled: saving || !!missing, busy: saving }}
          >
            {saving
              ? <ActivityIndicator color={C.onPrimary} accessibilityLabel="Saving workout" />
              : <Text style={s.saveBigBtnText}>{awaitingConfirmation ? 'Retry save' : isEditMode ? 'Save changes' : 'Save workout'}</Text>
            }
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      {showSuccess && (
        <Animated.View style={[s.successOverlay, { opacity: successOpacity }]} accessibilityViewIsModal>
          <Animated.View style={[s.successCard, { transform: [{ scale: successScale }] }]}>
            <View style={s.successIconCircle}>
              <Text style={s.successIconText}>✓</Text>
            </View>
            <Text style={s.successTitle} accessibilityRole="header">{isEditMode ? 'Workout updated' : 'Workout saved'}</Text>
            {!isEditMode && (
              <Text style={s.successPoints}>
                +{formatPts(calculatePoints({ steps: stepsVal, distance_km: distanceVal, duration_minutes: durationVal }))} to your total
              </Text>
            )}
            {isToday && streakSecured && !!streak?.current_streak && (
              <Text style={s.successStreak} accessibilityLiveRegion="polite">🔥 {streak.current_streak}-day streak</Text>
            )}
            {!!streakReceipt && <Text style={s.successSub}>{streakReceipt}</Text>}
            {!!successMessage && <Text style={s.successSub} accessibilityLiveRegion="polite">{successMessage}</Text>}
            {!!cooperativeGoal && !!selectedChallengeId && (
              <TouchableOpacity
                style={s.saveBigBtn}
                onPress={() => navigation.popTo('ChallengeDetail', { challengeId: selectedChallengeId, challengeName })}
                accessibilityRole="button"
              >
                <Text style={s.saveBigBtnText}>View team progress</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={cooperativeGoal ? s.doneLink : s.saveBigBtn} onPress={() => navigation.goBack()} accessibilityRole="button">
              <Text style={cooperativeGoal ? s.detailsToggleText : s.saveBigBtnText}>Done</Text>
            </TouchableOpacity>
          </Animated.View>
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  detailsToggle: { minHeight: 48, justifyContent: 'center', paddingVertical: 8, marginTop: 8 },
  detailsToggleText: { color: C.primary, fontFamily: F.bold, fontSize: 14 },
  container: { flex: 1, backgroundColor: C.bg },
  form: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 22,
    paddingHorizontal: 20,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  cancelText: { color: C.muted, fontSize: 15, fontWeight: '600', fontFamily: F.medium },
  headerAction: { minHeight: 48, justifyContent: 'center' },
  title: { flex: 1, fontSize: 20, fontFamily: F.disp, color: C.text },
  destination: { borderLeftWidth: 3, borderLeftColor: C.primary, paddingLeft: 12, gap: 4 },
  destinationTitle: { color: C.text, fontFamily: F.bold, fontSize: 16 },
  destinationNote: { color: C.muted, fontFamily: F.ui, fontSize: 13, lineHeight: 19 },

  scroll: { padding: 20 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    fontFamily: F.bold,
    color: C.muted,
    letterSpacing: 1.5,
    marginBottom: 10,
    marginTop: 20,
  },

  activityGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  activityBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 9,
    minHeight: 48,
  },
  activityBtnActive: {
    borderColor: C.primary + '50',
    backgroundColor: C.primary + '15',
  },
  activityEmoji: { fontSize: 16 },
  activityName: { fontSize: 13, fontWeight: '600', fontFamily: F.medium, color: C.muted },

  streakFields: { marginTop: 18, gap: 7 },
  streakHeading: { color: C.primarySoft, fontFamily: F.disp, fontSize: 18 },
  streakHint: { color: C.warmMuted, fontFamily: F.ui, fontSize: 13, lineHeight: 19 },
  streakReady: { color: C.successSoft, fontFamily: F.bold },
  streakRemaining: { color: C.goalAccent, fontFamily: F.medium, fontSize: 12, marginTop: 2 },

  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  statCard: {
    width: '48%',
    backgroundColor: C.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 11,
    paddingHorizontal: 13,
  },
  statCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 6 },
  statCardEmoji: { fontSize: 13 },
  statCardLabel: { fontSize: 11.5, fontWeight: '600', fontFamily: F.medium, color: C.muted },
  statCardField: {
    color: C.text,
    fontSize: 24,
    fontWeight: '700',
    fontFamily: F.bold,
    padding: 0,
  },

  dateChipRow: { flexDirection: 'row', gap: 8 },
  dateChip: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 20,
    paddingVertical: 9,
    paddingHorizontal: 14,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateChipActive: {
    backgroundColor: C.primary + '15',
    borderColor: C.primary + '50',
  },
  dateChipText: { color: C.muted, fontSize: 13, fontWeight: '600', fontFamily: F.medium },
  dateChipTextActive: { color: C.primary },

  challengeList: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  challengeChip: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 7,
    maxWidth: 200,
    minHeight: 48,
    justifyContent: 'center',
  },
  challengeChipActive: {
    borderColor: C.primary + '60',
    backgroundColor: C.primary + '15',
  },
  challengeChipText: { color: C.muted, fontSize: 13, fontWeight: '600', fontFamily: F.medium },

  mediaPicker: {
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: C.border,
    minHeight: 140,
  },
  mediaPreview: { width: '100%', height: 200 },
  mediaPlaceholder: {
    height: 140,
    backgroundColor: C.card,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  mediaIcon: { fontSize: 32 },
  mediaText: { color: C.muted, fontSize: 14, fontWeight: '600', fontFamily: F.medium },
  removeMedia: { alignItems: 'center', marginTop: 6 },
  removeMediaText: { color: C.error, fontSize: 13, fontWeight: '600', fontFamily: F.medium },

  captionInput: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    color: C.text,
    fontSize: 14,
    lineHeight: 22,
    minHeight: 80,
    textAlignVertical: 'top',
  },

  timerCard: {
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
    gap: 12,
  },
  timerDisplay: { fontSize: 42, fontWeight: '900', fontFamily: F.disp, color: C.text, letterSpacing: 2, fontVariant: ['tabular-nums'] },
  timerBtns: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  timerBtn: { backgroundColor: C.primary + '20', borderWidth: 1, borderColor: C.primary + '40', borderRadius: 10, paddingHorizontal: 20, paddingVertical: 9 },
  timerBtnActive: { backgroundColor: C.primary + '30', borderColor: C.primary + '80' },
  timerBtnText: { color: C.primary, fontWeight: '800', fontFamily: F.disp, fontSize: 14 },
  timerUseBtn: { backgroundColor: C.primary, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 9 },
  timerUseBtnText: { color: '#000', fontWeight: '800', fontFamily: F.disp, fontSize: 14 },
  timerResetText: { color: C.muted, fontSize: 13, fontWeight: '600', fontFamily: F.medium },

  footer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border, paddingHorizontal: 20, paddingVertical: 10, gap: 8 },
  saveBigBtn: {
    backgroundColor: C.primary,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 13,
    minHeight: 50,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBigBtnText: { color: C.onPrimary, fontSize: 16, fontFamily: F.disp, textAlign: 'center' },
  doneLink: { minHeight: 48, justifyContent: 'center', alignItems: 'center' },

  successOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
  },
  successCard: {
    backgroundColor: C.card,
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderColor: a(C.success, 0.25),
    width: '88%',
    maxWidth: 360,
  },
  successIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: a(C.success, 0.125),
    borderWidth: 2,
    borderColor: a(C.success, 0.375),
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  successIconText: { fontSize: 36, color: C.success, fontWeight: '900', fontFamily: F.disp, lineHeight: 40 },
  successTitle: { fontSize: 20, fontWeight: '900', fontFamily: F.disp, color: C.text },
  successPoints: { fontSize: 18, fontFamily: F.disp, color: C.celebration, textAlign: 'center' },
  successStreak: { fontSize: 16, fontFamily: F.bold, color: C.text, textAlign: 'center' },
  successSub: { fontSize: 14, lineHeight: 20, color: C.text2, textAlign: 'center', marginBottom: 6 },
});
