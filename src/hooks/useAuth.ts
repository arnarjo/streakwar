import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Alert } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { configurePurchases, logOutPurchases } from './usePremium';
import { cancelStreakReminders } from '../lib/streakNotification';
import type { Profile } from '../types/database';

WebBrowser.maybeCompleteAuthSession();

const resetRedirect = 'streakwar://reset-password';
const oauthRedirect = () => Linking.createURL('');
const callbackBase = (url: string) => url.split(/[?#]/, 1)[0].replace(/\/+$/, '');
type AuthResult = { error: Error | null };
type ProfileResult = { userId: string; profile: Profile | null };

async function signUp(email: string, password: string, username: string, fullName: string) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: oauthRedirect(), data: { username, full_name: fullName } },
  });
  return { error, needsEmailConfirmation: !error && !data.session };
}

async function signIn(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  return { error };
}

function requestPasswordReset(email: string) {
  return supabase.auth.resetPasswordForEmail(email, { redirectTo: resetRedirect });
}

function useAuthState() {
  const [session, setSession] = useState<Session | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [profileResult, setProfileResult] = useState<ProfileResult | null>(null);
  const [needsPasswordReset, setNeedsPasswordReset] = useState(false);

  const profileRequest = useRef(0);
  const browserSignInPending = useRef(false);
  const lastRedirect = useRef<{ url: string; result: Promise<AuthResult> } | null>(null);
  const userId = session?.user.id;

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      setInitialized(true);
      if (event === 'PASSWORD_RECOVERY') setNeedsPasswordReset(true);
      else if (!nextSession) setNeedsPasswordReset(false);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!initialized) return;
    if (userId && !needsPasswordReset) {
      configurePurchases(userId);
    } else {
      logOutPurchases();
      void cancelStreakReminders();
    }
  }, [initialized, needsPasswordReset, userId]);

  const refreshProfile = useCallback(async () => {
    if (!userId || needsPasswordReset) return;
    const request = ++profileRequest.current;
    let profile: Profile | null = null;
    let failed = false;
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, username, full_name, avatar_url, total_points, streak_freeze_credits, bio, is_admin, created_at')
        .eq('id', userId)
        .maybeSingle();
      failed = !!error;
      if (!error) profile = data;
    } catch {
      failed = true;
    }
    if (request !== profileRequest.current) return;
    setProfileResult(previous =>
      failed && previous?.userId === userId && previous.profile
        ? previous
        : { userId, profile }
    );
  }, [needsPasswordReset, userId]);

  useEffect(() => {
    if (!userId) setProfileResult(null);
    void refreshProfile();
    return () => { profileRequest.current++; };
  }, [refreshProfile, userId]);

  const finishRedirect = useCallback((url: string): Promise<AuthResult> => {
    const base = callbackBase(url);
    const isRecovery = base === resetRedirect;
    if (!isRecovery && base !== callbackBase(oauthRedirect())) return Promise.resolve({ error: null });
    if (lastRedirect.current?.url === url) return lastRedirect.current.result;

    // Keep the token exchange shared between the browser result and native link event.
    const result = (async () => {
      const callback = new URL(url);

      const fragment = new URLSearchParams(callback.hash.slice(1));
      const code = callback.searchParams.get('code');
      const access_token = fragment.get('access_token');
      const refresh_token = fragment.get('refresh_token');
      if (callback.searchParams.has('error') || fragment.has('error')) {
        return { error: new Error(isRecovery ? 'This password reset link is invalid or expired.' : 'Sign-in was not completed. Try again or continue with email.') };
      }

      const exchange = code
        ? await supabase.auth.exchangeCodeForSession(code)
        : access_token && refresh_token
          ? await supabase.auth.setSession({ access_token, refresh_token })
          : null;
      if (!exchange) return { error: new Error('The sign-in link is incomplete. Please try again.') };
      if (!exchange.error && (isRecovery || fragment.get('type') === 'recovery') && exchange.data.session) setNeedsPasswordReset(true);
      return { error: exchange.error };
    })().catch(() => ({ error: new Error('Could not complete sign-in. Please try again.') }));

    lastRedirect.current = { url, result };
    void result.then(({ error }) => {
      if (error && lastRedirect.current?.result === result) lastRedirect.current = null;
    });
    return result;
  }, []);

  useEffect(() => {
    let active = true;
    const handleUrl = async (url: string) => {
      const recovery = callbackBase(url) === resetRedirect;
      // A plain launcher link has no auth response. A foreground browser owns its own feedback.
      if (!recovery && !/[?#&](?:code|access_token|refresh_token|error)=/.test(url)) return;
      const showError = recovery || !browserSignInPending.current;
      const { error } = await finishRedirect(url);
      if (active && error && showError) {
        Alert.alert(recovery ? 'Could not reset password' : 'Sign in failed', error.message);
      }
    };
    const link = Linking.addEventListener('url', ({ url }) => { void handleUrl(url); });
    void Linking.getInitialURL().then(url => { if (active && url) void handleUrl(url); }).catch(() => {});
    return () => {
      active = false;
      link.remove();
    };
  }, [finishRedirect]);

  async function signInWithProvider(provider: 'google' | 'facebook'): Promise<AuthResult> {
    if (browserSignInPending.current) return { error: null };
    browserSignInPending.current = true;
    try {
      const redirectUri = oauthRedirect();
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo: redirectUri, skipBrowserRedirect: true },
      });
      if (error || !data.url) return { error: error ?? new Error('Could not open sign-in.') };
      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectUri);
      if (result.type === 'cancel' || result.type === 'dismiss') return { error: null };
      if (result.type !== 'success' || callbackBase(result.url) !== callbackBase(redirectUri)) {
        return { error: new Error('Could not return to StreakWar. Please try again.') };
      }
      return await finishRedirect(result.url);
    } catch {
      return { error: new Error('Could not open sign-in. Check your connection and try again.') };
    } finally {
      browserSignInPending.current = false;
    }
  }

  async function signOut() {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) Alert.alert('Could not sign out', 'Please try again.');
    } catch {
      Alert.alert('Could not sign out', 'Check your connection and try again.');
    }
  }

  const currentProfile = profileResult?.userId === userId ? profileResult?.profile ?? null : null;

  return {
    session,
    initialized,
    profile: currentProfile,
    loading: !initialized || (!!userId && !needsPasswordReset && profileResult?.userId !== userId),
    needsPasswordReset,
    refreshProfile,
    requestPasswordReset,
    signUp,
    signIn,
    signInWithProvider,
    signOut,
  };
}

const AuthContext = createContext<ReturnType<typeof useAuthState> | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  return createElement(AuthContext.Provider, { value: useAuthState() }, children);
}

export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('useAuth requires AuthProvider');
  return auth;
}
