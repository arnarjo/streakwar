import { useEffect, useRef, useCallback } from 'react';
import { AppState } from 'react-native';
import { logger } from '../lib/logger';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import { scheduleStreakReminder } from '../lib/streakNotification';
import { leagueWeek } from '../lib/dateUtils';
import type { NavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList } from '../navigation/RootNavigator';

interface NotificationData {
  screen?: string;
  challenge_id?: string;
  user_id?: string;
  week?: string;
}

try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
} catch {
  // non-critical
}

export function usePushNotifications(
  userId: string,
  navigationRef: NavigationContainerRef<RootStackParamList>
) {
  const notificationListener = useRef<Notifications.EventSubscription>(undefined);
  const responseListener = useRef<Notifications.EventSubscription>(undefined);
  const lastTap = useRef<string | null>(null);

  const refreshReminders = useCallback(async () => {
    if (!userId) return;
    const [{ data: streakData }, { data: profile }] = await Promise.all([
      supabase
        .from('user_streaks')
        .select('current_streak, last_active_date')
        .eq('user_id', userId)
        .single(),
      supabase
        .from('profiles')
        .select('full_name, username')
        .eq('id', userId)
        .single()
    ]);

    const firstName = profile?.full_name?.split(' ')[0] ?? profile?.username;

    await scheduleStreakReminder(
      userId,
      streakData?.current_streak ?? 0,
      streakData?.last_active_date,
      firstName
    ).catch(() => {});
  }, [userId]);

  useEffect(() => {
    if (!userId) return;

    registerForPushNotifications(userId, refreshReminders).catch((e) =>
      logger.warn('[PushNotifications] registration failed:', e)
    );

    // Re-schedule reminders each time the app comes to the foreground so
    // the streak count stays current and the repeating triggers are re-created
    // if they were ever cleared (e.g. OS notification reset).
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshReminders();
    });

    notificationListener.current = Notifications.addNotificationReceivedListener(() => {
      // foreground notification received
    });

    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let liveTapReceived = false;
    function openTap(response: Notifications.NotificationResponse, attempt = 0) {
      if (!active) return;
      clearTimeout(timer);
      const { date, request } = response.notification;
      const data = request.content.data as NotificationData;
      const key = `${request.identifier}/${date}/${response.actionIdentifier}`;
      if (lastTap.current === key || (data?.user_id && data.user_id !== userId)) return;
      if (!navigationRef.isReady()) {
        if (attempt < 50) timer = setTimeout(() => openTap(response, attempt + 1), 100);
        return;
      }
      lastTap.current = key;
      handleNotificationResponse(response, navigationRef);
      void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    }
    responseListener.current = Notifications.addNotificationResponseReceivedListener(response => {
      liveTapReceived = true;
      openTap(response);
    });
    void Notifications.getLastNotificationResponseAsync().then(response => {
      if (response && !liveTapReceived) openTap(response);
    }).catch(() => {});

    return () => {
      active = false;
      clearTimeout(timer);
      appStateSub.remove();
      notificationListener.current?.remove();
      responseListener.current?.remove();
    };
  }, [userId, refreshReminders]);
}

function handleNotificationResponse(
  response: Notifications.NotificationResponse,
  navigationRef: NavigationContainerRef<RootStackParamList>,
) {
  if (!navigationRef.isReady()) return;
  const { content } = response.notification.request;
  const data = content.data as NotificationData;
  if (data?.screen === 'LogWorkout') {
    navigationRef.navigate('LogWorkout');
    return;
  }
  const legacyRecap = !data?.screen && !data?.challenge_id
    && content.title === 'Your weekly recap is ready 📊' && content.body === 'See how you did this week!';
  if (data?.screen === 'WeeklyRecap' || legacyRecap) {
    // Expo SDK 54 native notifications can carry seconds on iOS and milliseconds on Android.
    const stamp = response.notification.date;
    const received = stamp < 1e12 ? stamp * 1000 : stamp;
    const week = data?.week ?? (Number.isFinite(received) && received > 0
      ? leagueWeek(new Date(received - 7 * 86_400_000)).start : undefined);
    navigationRef.navigate('WeeklyRecap', { week });
  } else if (data?.challenge_id) {
    navigationRef.navigate('ChallengeDetail', { challengeId: data.challenge_id });
  }
}

async function registerForPushNotifications(
  userId: string,
  refreshReminders: () => Promise<void>,
) {
  if (!Device.isDevice) return;

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'default',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
    });
  }

  const { status: existing } = await Notifications.getPermissionsAsync();
  let finalStatus = existing;
  if (existing !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;

    // Permissions just granted — schedule reminders immediately
    if (finalStatus === 'granted') {
      await refreshReminders();
    }
  }
  if (finalStatus !== 'granted') {
    logger.warn('[PushNotifications] permission denied');
    return;
  }

  // Schedule reminders with actual streak count now that permissions are confirmed
  await refreshReminders();

  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) {
    logger.warn('[PushNotifications] no projectId found in config');
    return;
  }

  let token: string;
  try {
    token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch (e) {
    logger.warn('[PushNotifications] getExpoPushTokenAsync failed:', e);
    return;
  }

  const { error } = await supabase
    .from('user_device_tokens')
    .upsert({ user_id: userId, push_token: token, updated_at: new Date().toISOString() });

  if (error) logger.warn('[PushNotifications] failed to save token:', error);
}
