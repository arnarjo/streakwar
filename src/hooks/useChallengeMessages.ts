import { useState, useCallback, useRef } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../lib/supabase';

export const TRASH_TALK_MESSAGES: Record<string, string> = {
  see_you_at_top:    'See you at the top 🔥',
  just_giving_up:    'Just giving up already?',
  warming_up:        "I'm just warming up 💪",
  may_best_win:      'May the best win 😤',
  falling_behind:    "You're falling behind 📉",
  gg_better_athlete: 'GG, better athlete won 🏆',
};

interface ChallengeMessage {
  id: string;
  sender_id: string;
  message_key: string;
  created_at: string;
  sender?: { username: string; full_name: string | null };
}

export function useChallengeMessages(challengeId: string, userId: string, visible: boolean) {
  const scope = challengeId + '/' + userId;
  const [snapshot, setSnapshot] = useState<{ scope: string; messages: ChallengeMessage[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const visibleFetch = useRef<(() => Promise<void>) | null>(null);

  const fetch = useCallback(async () => {
    if (!challengeId || !userId) return;
    const request = ++generation.current;
    setLoading(true);
    try {
      const { data, error } = await supabase.from('challenge_messages')
        .select('id,sender_id,message_key,created_at,sender:profiles!challenge_messages_sender_id_fkey(username,full_name)')
        .eq('challenge_id', challengeId).in('message_key', Object.keys(TRASH_TALK_MESSAGES))
        .order('created_at', { ascending: false }).limit(20);
      if (error) throw error;
      if (request === generation.current) {
        const messages = (data ?? []).map(row => ({
          ...row, sender: Array.isArray(row.sender) ? row.sender[0] : row.sender,
        }));
        setSnapshot({ scope, messages });
        setFailed(false);
      }
    } catch {
      if (request === generation.current) setFailed(true);
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [challengeId, userId, scope]);

  useFocusEffect(useCallback(() => {
    if (!visible || !userId) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const onState = (state: string) => {
      clearInterval(timer);
      if (state === 'active') {
        visibleFetch.current = fetch;
        void fetch();
        timer = setInterval(fetch, 30_000);
      } else {
        visibleFetch.current = null;
        generation.current++;
      }
    };
    onState(AppState.currentState ?? 'active');
    const listener = AppState.addEventListener('change', onState);
    return () => { visibleFetch.current = null; generation.current++; clearInterval(timer); listener.remove(); };
  }, [visible, userId, fetch]));

  const sendMessage = async (messageKey: string): Promise<string | null> => {
    if (!userId || !Object.prototype.hasOwnProperty.call(TRASH_TALK_MESSAGES, messageKey) || pending.current) return null;
    pending.current = true;
    setSending(true);
    try {
      const { error } = await supabase.from('challenge_messages').insert({
        challenge_id: challengeId, sender_id: userId, message_key: messageKey,
      });
      if (error) return error.code ? 'Could not send this message.' : 'Delivery is unconfirmed. Refresh the conversation to check.';
      if (visibleFetch.current === fetch) await fetch();
      return null;
    } catch {
      return 'Delivery is unconfirmed. Refresh the conversation to check.';
    } finally {
      pending.current = false;
      setSending(false);
    }
  };

  return { messages: snapshot?.scope === scope ? snapshot.messages : [], sending, loading, failed, fetch, sendMessage };
}
