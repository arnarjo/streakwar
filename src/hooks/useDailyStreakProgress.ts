import { useCallback, useRef, useState } from 'react';
import { AppState, DeviceEventEmitter } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { fetchDailyStreakActivity, NATIVE_ACTIVITY_SYNCED, type DailyStreakActivity } from '../lib/dailyStreak';
import { toLocalDate } from '../lib/dateUtils';

export function useDailyStreakProgress(userId: string, refreshStreak: () => Promise<void>) {
  const [today, setToday] = useState(() => toLocalDate(new Date()));
  const [snapshot, setSnapshot] = useState<{
    userId: string; date: string; activity: DailyStreakActivity | null; error: boolean;
  } | null>(null);
  const sequence = useRef(0);

  const refresh = useCallback(async () => {
    const date = toLocalDate(new Date());
    setToday(date);
    if (!userId) return;
    const request = ++sequence.current;
    try {
      const [activity] = await Promise.all([fetchDailyStreakActivity(userId, date), refreshStreak()]);
      if (request === sequence.current) setSnapshot({ userId, date, activity, error: false });
    } catch {
      if (request === sequence.current) {
        setSnapshot(previous => ({
          userId, date, error: true,
          activity: previous?.userId === userId && previous.date === date ? previous.activity : null,
        }));
      }
    }
  }, [userId, refreshStreak]);

  useFocusEffect(useCallback(() => {
    let midnight: ReturnType<typeof setTimeout>;
    const onOpen = () => {
      void refresh();
      clearTimeout(midnight);
      const now = new Date();
      const next = new Date(now);
      next.setHours(24, 0, 0, 0);
      midnight = setTimeout(onOpen, next.getTime() - now.getTime());
    };
    onOpen();
    const app = AppState.addEventListener('change', state => {
      if (state === 'active') onOpen();
      else clearTimeout(midnight);
    });
    const synced = DeviceEventEmitter.addListener(NATIVE_ACTIVITY_SYNCED, (owner: string) => {
      if (owner === userId) void refresh();
    });
    return () => {
      sequence.current++;
      clearTimeout(midnight);
      app.remove();
      synced.remove();
    };
  }, [refresh, userId]));

  const current = snapshot?.date === today && snapshot.userId === userId ? snapshot : null;
  return { today, activity: current?.activity ?? null, error: current?.error ?? false, refresh };
}
