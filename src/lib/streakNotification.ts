/**
 * Schedules two daily repeating reminders:
 *  - 8am: motivational morning nudge
 *  - 8pm: streak-at-risk reminder
 *
 * Call scheduleStreakReminder() on login and whenever the streak changes.
 * Call cancelStreakReminders() on logout.
 */

import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { toLocalDate } from './dateUtils';
import { logger } from './logger';
import { supabase } from './supabase';

const MORNING_ID = 'streakwar-morning-reminder';
const EVENING_BASE_ID = 'streakwar-evening-reminder-';
let reminderQueue = Promise.resolve();

export function streakReminderPreferenceKey(userId: string) {
  return `notif_prefs_${userId}`;
}

function queueReminderUpdate(update: () => Promise<void>) {
  reminderQueue = reminderQueue.then(update).catch(error => {
    logger.warn('[StreakNotification] update failed', error);
  });
  return reminderQueue;
}

/**
 * Schedule (or refresh) daily reminders.
 * Morning: 8am daily nudge.
 * Evening: a check-in at 8pm, unless today already has a workout.
 */
export function scheduleStreakReminder(
  userId: string,
  currentStreak: number,
  lastLoggedDate?: string | null,
  userName?: string | null
): Promise<void> {
  return queueReminderUpdate(async () => {
    const stored = await AsyncStorage.getItem(streakReminderPreferenceKey(userId));
    if (stored && JSON.parse(stored).streakReminder === false) return;
    const { data } = await supabase.auth.getSession();
    if (data.session?.user.id !== userId) return;
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') return;

    // 1. Morning Reminder (Always daily) — cancel first to prevent Android duplicate triggers
    await Notifications.cancelScheduledNotificationAsync(MORNING_ID).catch(() => {});
    await Notifications.scheduleNotificationAsync({
      identifier: MORNING_ID,
      content: {
        title: userName ? `Good morning, ${userName}!` : 'Good morning!',
        body: 'Ready to move? Open StreakWar to log a workout.',
        sound: true,
        data: { screen: 'LogWorkout', user_id: userId },
        ...(Platform.OS === 'android' && { channelId: 'default' }),
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour: 8,
        minute: 0,
      },
    });

    // 2. Evening Reminders (One-time triggers for the next 7 days)
    // First, clear existing evening reminders to avoid duplicates
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const n of scheduled) {
      if (n.identifier.startsWith(EVENING_BASE_ID)) {
        await Notifications.cancelScheduledNotificationAsync(n.identifier);
      }
    }

    const todayStr = toLocalDate(new Date());
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const continuingToday = currentStreak > 0 && lastLoggedDate === toLocalDate(yesterday);

    for (let i = 0; i < 7; i++) {
      const date = new Date();
      date.setDate(date.getDate() + i);
      const dateStr = toLocalDate(date);

      if (i === 0 && lastLoggedDate === todayStr) continue;

      // Set to 8:00 PM
      date.setHours(20, 0, 0, 0);

      // If 8 PM today has already passed, skip today
      if (date.getTime() < Date.now()) continue;

      const title = userName ? `${userName}, time for a check-in?` : 'Time for a check-in?';
      const body = i === 0 && continuingToday
        ? `A workout today can extend your ${currentStreak}-day streak.`
        : 'Open StreakWar to see your progress or log a workout.';

      await Notifications.scheduleNotificationAsync({
        identifier: `${EVENING_BASE_ID}${dateStr}`,
        content: {
          title,
          body,
          sound: true,
          data: { screen: 'LogWorkout', user_id: userId },
          ...(Platform.OS === 'android' && { channelId: 'default' }),
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
      });
    }
  });
}

/** Cancel all streak reminders (e.g. on logout). */
export function cancelStreakReminders(): Promise<void> {
  return queueReminderUpdate(async () => {
    await Notifications.cancelScheduledNotificationAsync(MORNING_ID).catch(() => {});
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const n of scheduled) {
      if (n.identifier.startsWith(EVENING_BASE_ID)) {
        await Notifications.cancelScheduledNotificationAsync(n.identifier);
      }
    }
  });
}
