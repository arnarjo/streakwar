import { Alert } from 'react-native';
import { toLocalDate } from './dateUtils';
import type { UserStreak } from '../types/database';

export type StreakFreezeOffer = {
  kind: 'protect' | 'recover';
  days: number;
  streakDays: number;
  credits: number;
  firstDate: string;
  lastDate: string;
};

export function displayStreak(streak: UserStreak, now = new Date()): UserStreak {
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  return streak.current_streak > 0 && streak.last_active_date && streak.last_active_date < toLocalDate(yesterday)
    ? { ...streak, current_streak: 0 }
    : streak;
}

export function confirmFreezeLabel(offer: StreakFreezeOffer) {
  return offer.days === 1 ? 'Use 1 freeze' : `Use ${offer.days} freezes`;
}

export function promptStreakFreeze(offer: StreakFreezeOffer, onUse: () => Promise<boolean>) {
  const recover = offer.kind === 'recover';
  const creditText = offer.days === 1 ? 'one freeze credit' : `${offer.days} freeze credits`;
  const missedDays = offer.days === 1 ? 'a day' : `${offer.days} days`;
  Alert.alert(
    recover ? 'Restore your streak?' : 'Protect today’s streak?',
    recover
      ? `You missed ${missedDays}. Use ${creditText} to keep your ${offer.streakDays}-day streak.`
      : `Use ${creditText} to protect your ${offer.streakDays}-day streak for today.`,
    [
      { text: 'Save for later', style: 'cancel' },
      { text: confirmFreezeLabel(offer), onPress: async () => {
        try {
          if (await onUse()) {
            Alert.alert(recover ? 'Streak restored!' : 'Streak protected!', recover
              ? 'Your missed days are covered.'
              : 'Today is covered.');
            return;
          }
        } catch {
          // A failed refresh or confirmation has the same retry message.
        }
        Alert.alert('Could not confirm freeze', 'Check your streak and try again.');
      } },
    ],
    { cancelable: true },
  );
}
