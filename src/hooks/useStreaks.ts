import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { logger } from '../lib/logger';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { toLocalDate } from '../lib/dateUtils';
import { displayStreak, type StreakFreezeOffer } from '../lib/streakFreeze';
import type { UserStreak } from '../types/database';
import { STREAK_MILESTONE_THRESHOLDS } from '../types/database';

async function recordMilestone(userId: string, count: number) {
  await supabase
    .from('streak_milestones')
    .upsert({ user_id: userId, streak_count: count }, { onConflict: 'user_id,streak_count', ignoreDuplicates: true });
}

export function useStreaks(userId: string, { loadOnMount = true, withFreezeOffers = false } = {}) {
  const [streak, setStreak] = useState<UserStreak | null>(null);
  const [freezeCredits, setFreezeCredits] = useState(0);
  const [freeze, setFreeze] = useState<{ userId: string; date: string } | null>(null);
  const [offerState, setOfferState] = useState<{ userId: string; date: string; offer: StreakFreezeOffer | null } | null>(null);
  const confirmingFreeze = useRef(false);
  const today = toLocalDate(new Date());
  const frozenToday = freeze?.userId === userId && freeze.date === today;
  const channelRef = useRef<RealtimeChannel | null>(null);
  const readSequence = useRef(0);
  const freezeSequence = useRef(0);

  const refreshStreak = useCallback(async () => {
    if (!userId) return;
    const request = ++readSequence.current;
    const date = toLocalDate(new Date());
    const [streakResult, offerResult] = await Promise.all([
      supabase.from('user_streaks').select('*').eq('user_id', userId).maybeSingle(),
      withFreezeOffers ? supabase.rpc('my_streak_freeze_offer', { p_today: date }) : null,
    ]);
    if (request !== readSequence.current) return;
    if (streakResult.error) throw streakResult.error;
    setStreak(streakResult.data);
    if (offerResult) setOfferState({ userId, date, offer: offerResult.error ? null : offerResult.data });
  }, [userId, withFreezeOffers]);

  const fetchFreezeState = useCallback(async () => {
    const request = ++freezeSequence.current;
    if (!userId) return;
    const [profile, used] = await Promise.all([
      supabase.from('profiles').select('streak_freeze_credits').eq('id', userId).single(),
      supabase.from('streak_freeze_uses').select('id').eq('user_id', userId).eq('freeze_date', today).maybeSingle(),
    ]);
    if (request !== freezeSequence.current) return;
    if (!profile.error) setFreezeCredits(profile.data?.streak_freeze_credits ?? 0);
    if (!used.error) setFreeze(used.data ? { userId, date: today } : null);
  }, [userId, today]);

  const lastActiveDate = streak?.last_active_date;
  useEffect(() => {
    void fetchFreezeState().catch(() => logger.warn('[streak] Could not load freeze status'));
    return () => { freezeSequence.current++; };
  }, [fetchFreezeState, lastActiveDate]);

  useEffect(() => {
    if (!userId) return;

    let active = true;

    if (loadOnMount) void refreshStreak().catch(() => logger.warn('[streak] Could not load streak'));

    // Unique name per subscription so Supabase always creates a fresh channel
    // instead of reusing an already-subscribed one (which would throw).
    const channelName = `user_streaks:${userId}:${Date.now()}`;

    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'user_streaks', filter: `user_id=eq.${userId}` },
        (payload) => {
          if (!active) return;
          readSequence.current++;
          if (payload.eventType === 'DELETE') { setStreak(null); setOfferState(null); return; }
          const next = payload.new as UserStreak;
          const prev = payload.old as Partial<UserStreak>;
          setStreak(next);
          if (withFreezeOffers) void refreshStreak().catch(() => logger.warn('[streak] Could not refresh freeze offer'));
          if (next.current_streak > (prev.current_streak ?? 0)) {
            for (const t of STREAK_MILESTONE_THRESHOLDS) {
              if (next.current_streak >= t && (prev.current_streak ?? 0) < t) {
                recordMilestone(userId, t).catch((e) => logger.warn('[streak] recordMilestone failed', e));
              }
            }
          }
        }
      )
      .subscribe();

    channelRef.current = channel;

    return () => {
      active = false;
      readSequence.current++;
      supabase.removeChannel(channel).catch(() => {});
      channelRef.current = null;
    };
  }, [userId, loadOnMount, refreshStreak, withFreezeOffers]);

  const freezeStreak = useCallback(async (offer: StreakFreezeOffer): Promise<boolean> => {
    if (!userId || confirmingFreeze.current) return false;
    confirmingFreeze.current = true;
    try {
      const { data, error } = await supabase.rpc('confirm_streak_freeze', {
        p_user_id: userId, p_today: toLocalDate(new Date()), p_first_date: offer.firstDate, p_last_date: offer.lastDate,
      });
      if (!error && data === true) setOfferState(null);
      await Promise.allSettled([refreshStreak(), fetchFreezeState()]);
      return !error && data === true;
    } finally {
      confirmingFreeze.current = false;
    }
  }, [userId, refreshStreak, fetchFreezeState]);

  const freezeOffer = offerState?.userId === userId && offerState.date === today ? offerState.offer : null;
  return { streak: streak?.user_id === userId ? displayStreak(streak) : null,
    freezeCredits, frozenToday, freezeOffer, freezeStreak, refreshStreak };
}
