import 'react-native-url-polyfill/auto';
import React from 'react';
import { Alert, Dimensions, Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { AuthProvider, useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import SignupScreen from '../screens/auth/SignupScreen';
import LoginScreen from '../screens/auth/LoginScreen';
import ResetPasswordScreen from '../screens/auth/ResetPasswordScreen';
import { SocialSignInButtons } from '../components/SocialSignInButtons';

jest.mock('expo-linking', () => ({
  createURL: () => 'streakwar://',
  addEventListener: jest.fn(),
  getInitialURL: jest.fn(),
}));

jest.mock('expo-web-browser', () => ({
  maybeCompleteAuthSession: jest.fn(),
  openAuthSessionAsync: jest.fn(),
}));

jest.mock('../hooks/usePremium', () => ({
  configurePurchases: jest.fn(),
  logOutPurchases: jest.fn(),
}));

jest.mock('../lib/streakNotification', () => ({
  cancelStreakReminders: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../lib/supabase', () => ({
  supabase: {
    from: jest.fn(),
    auth: {
      onAuthStateChange: jest.fn(),
      signUp: jest.fn(),
      signInWithPassword: jest.fn(),
      updateUser: jest.fn(),
      signInWithOAuth: jest.fn(),
      exchangeCodeForSession: jest.fn(),
      setSession: jest.fn(),
    },
  },
}));

const session = { user: { id: 'user-1' } };
const profile = { id: 'user-1', username: 'test' };
const onAuthStateChange = supabase.auth.onAuthStateChange as jest.Mock;
const from = supabase.from as jest.Mock;
const addLinkListener = Linking.addEventListener as jest.Mock;

function emitAuth(event: string, next: typeof session | null) {
  onAuthStateChange.mock.calls[0][0](event, next);
}

function emitLink(url: string) {
  addLinkListener.mock.calls[0][1]({ url });
}

beforeEach(() => {
  jest.clearAllMocks();
  onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: jest.fn() } } });
  addLinkListener.mockReturnValue({ remove: jest.fn() });
  (Linking.getInitialURL as jest.Mock).mockResolvedValue(null);
  from.mockReturnValue({
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: profile, error: null }),
  });
});

it('scrolls step 1 to Username and Next once Username has focus, not while Full name is typed in', () => {
  render(
    <SafeAreaProvider initialMetrics={{
      frame: { x: 0, y: 0, width: 360, height: 640 },
      insets: { top: 0, left: 0, bottom: 0, right: 0 },
    }}>
      <AuthProvider><SignupScreen navigation={{ navigate: jest.fn() } as never} /></AuthProvider>
    </SafeAreaProvider>,
  );
  const scroll = screen.UNSAFE_getByType(ScrollView);
  const scrollToEnd = jest.spyOn(scroll.instance, 'scrollToEnd');
  const username = screen.UNSAFE_getAllByType(TextInput)[1];
  const usernameFocused = jest.spyOn(username.instance, 'isFocused').mockReturnValue(false);
  fireEvent(scroll, 'layout', { nativeEvent: { layout: { height: 300 } } });
  expect(scrollToEnd).not.toHaveBeenCalled();

  fireEvent(screen.getByPlaceholderText('jane.smith'), 'focus');
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
  usernameFocused.mockReturnValue(true);
  fireEvent(scroll, 'layout', { nativeEvent: { layout: { height: 280 } } });
  expect(scrollToEnd).toHaveBeenCalledTimes(2);
});

it('starts step 2 at its heading and keeps the form above the Android keyboard', () => {
  const os = jest.replaceProperty(Platform, 'OS', 'android');
  const listeners: Record<string, (e: unknown) => void> = {};
  const addListener = jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, cb: (e: unknown) => void) => {
    listeners[event] = cb;
    return { remove: jest.fn() };
  }) as never);
  try {
    render(
      <SafeAreaProvider initialMetrics={{
        frame: { x: 0, y: 0, width: 360, height: 640 },
        insets: { top: 0, left: 0, bottom: 0, right: 0 },
      }}>
        <AuthProvider><SignupScreen navigation={{ navigate: jest.fn() } as never} /></AuthProvider>
      </SafeAreaProvider>,
    );
    const form = () => StyleSheet.flatten(screen.UNSAFE_getByType(KeyboardAvoidingView).props.style);
    act(() => listeners.keyboardDidShow({ endCoordinates: { height: 280, screenY: 640 } }));
    expect(form().paddingBottom).toBe(280);
    act(() => listeners.keyboardDidHide({ endCoordinates: { height: 0, screenY: 640 } }));
    expect(form().paddingBottom).toBe(0);
    // Android 11 reports the first keyboard before it is drawn: no height, less the navigation bar.
    act(() => listeners.keyboardDidShow({ endCoordinates: { height: -48, screenY: 592 } }));
    expect(form().paddingBottom).toBeCloseTo(Dimensions.get('window').height * 0.45);
    act(() => listeners.keyboardDidHide({ endCoordinates: { height: 0, screenY: 640 } }));

    const scrollTo = jest.spyOn(screen.UNSAFE_getByType(ScrollView).instance, 'scrollTo');
    fireEvent.changeText(screen.getByPlaceholderText('Jane Smith'), 'Test Runner');
    fireEvent.changeText(screen.getByPlaceholderText('jane.smith'), 'test.runner');
    fireEvent.press(screen.getByText('Next →'));
    expect(screen.getByPlaceholderText('you@example.com')).toBeTruthy();
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
  } finally { addListener.mockRestore(); os.restore(); }
});

it.each([true, false])('asks for email confirmation only when signup has no session (active session: %s)', async hasSession => {
  const signUp = supabase.auth.signUp as jest.Mock;
  signUp.mockResolvedValueOnce({ data: { session: hasSession ? session : null }, error: null });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    const navigate = jest.fn();
    render(
      <SafeAreaProvider initialMetrics={{
        frame: { x: 0, y: 0, width: 360, height: 800 },
        insets: { top: 0, left: 0, bottom: 0, right: 0 },
      }}>
        <AuthProvider><SignupScreen navigation={{ navigate } as never} /></AuthProvider>
      </SafeAreaProvider>,
    );
    fireEvent.changeText(screen.getByPlaceholderText('Jane Smith'), 'Test Runner');
    fireEvent.changeText(screen.getByPlaceholderText('jane.smith'), 'test.runner');
    fireEvent.press(screen.getByText('Next →'));
    fireEvent.changeText(screen.getByPlaceholderText('you@example.com'), 'runner@example.com');
    fireEvent.changeText(screen.getByPlaceholderText('Create a password'), 'Example123!');
    expect(screen.getByText(/8 characters.*capital.*lowercase.*number.*symbol/)).toBeTruthy();
    fireEvent.changeText(screen.getByPlaceholderText('Repeat your password'), 'Example123!');
    await act(async () => { fireEvent.press(screen.getByText('Create account 🚀')); });
    expect(signUp).toHaveBeenCalledTimes(1);
    expect(signUp.mock.calls[0][0].options.emailRedirectTo).toBe('streakwar://');
    expect(navigate).not.toHaveBeenCalled();
    if (hasSession) expect(alert).not.toHaveBeenCalled();
    else expect(alert).toHaveBeenCalledWith('Check your inbox', expect.any(String), expect.any(Array));
  } finally {
    alert.mockRestore();
  }
});

it('shares one auth subscription and one profile lookup across consumers', async () => {
  const { result } = renderHook(() => ({ first: useAuth(), second: useAuth() }), { wrapper: AuthProvider });
  await act(async () => { emitAuth('INITIAL_SESSION', session); });

  expect(onAuthStateChange).toHaveBeenCalledTimes(1);
  expect(from).toHaveBeenCalledTimes(1);
  expect(result.current.first.profile).toEqual(profile);
  expect(result.current.second).toBe(result.current.first);
  expect(result.current.first.loading).toBe(false);
});

it('ignores a pending profile response after sign-out', async () => {
  let resolveProfile!: (value: { data: typeof profile; error: null }) => void;
  const pendingProfile = new Promise(resolve => { resolveProfile = resolve; });
  from.mockReturnValueOnce({
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: () => pendingProfile,
  });
  const { result } = renderHook(useAuth, { wrapper: AuthProvider });
  await act(async () => { emitAuth('INITIAL_SESSION', session); });
  await act(async () => { emitAuth('SIGNED_OUT', null); });
  await act(async () => { resolveProfile({ data: profile, error: null }); });

  expect(result.current.profile).toBeNull();
  expect(result.current.session).toBeNull();
  expect(result.current.loading).toBe(false);
});

it.each(['google', 'facebook'] as const)('exchanges the %s authorization code once when the browser and app both receive it', async provider => {
  const verifierCallback = 'streakwar://?code=example-code';
  const exchange = supabase.auth.exchangeCodeForSession as jest.Mock;
  exchange.mockResolvedValue({ data: { session }, error: null });
  (supabase.auth.signInWithOAuth as jest.Mock).mockResolvedValue({
    data: { url: 'https://example.invalid/sign-in' }, error: null,
  });
  (WebBrowser.openAuthSessionAsync as jest.Mock).mockImplementation(async () => {
    emitLink(verifierCallback);
    return { type: 'success', url: verifierCallback };
  });

  const { result } = renderHook(useAuth, { wrapper: AuthProvider });
  await act(async () => { await result.current.signInWithProvider(provider); });
  expect(exchange).toHaveBeenCalledTimes(1);
  expect(exchange).toHaveBeenCalledWith('example-code');
});

it.each(['google', 'facebook'] as const)('opens the signed-in profile once after %s returns tokens to Android', async provider => {
  const callback = 'streakwar://#access_token=example-access&refresh_token=example-refresh&provider_token=example-provider';
  (supabase.auth.signInWithOAuth as jest.Mock).mockResolvedValue({
    data: { url: `https://example.invalid/${provider}` }, error: null,
  });
  (WebBrowser.openAuthSessionAsync as jest.Mock).mockImplementation(async () => {
    emitLink(callback);
    return { type: 'success', url: callback };
  });
  (supabase.auth.setSession as jest.Mock).mockImplementation(async () => {
    emitAuth('SIGNED_IN', session);
    return { data: { session }, error: null };
  });

  const { result } = renderHook(useAuth, { wrapper: AuthProvider });
  await act(async () => {
    expect(await result.current.signInWithProvider(provider)).toEqual({ error: null });
  });
  await waitFor(() => expect(result.current.profile).toEqual(profile));
  expect(result.current.loading).toBe(false);
  expect(result.current.needsPasswordReset).toBe(false);
  expect(supabase.auth.signInWithOAuth).toHaveBeenCalledWith({
    provider,
    options: { redirectTo: 'streakwar://', skipBrowserRedirect: true },
  });
  expect(supabase.auth.setSession).toHaveBeenCalledTimes(1);
  expect(supabase.auth.setSession).toHaveBeenCalledWith({
    access_token: 'example-access', refresh_token: 'example-refresh',
  });
});

it('offers Google and Facebook in the closed Alpha and keeps Facebook behind the production flag', () => {
  const config = require('../../eas.json').build;
  const previous = process.env.EXPO_PUBLIC_FACEBOOK_LOGIN_ENABLED;
  try {
    expect(config.production.env.EXPO_PUBLIC_FACEBOOK_LOGIN_ENABLED).toBe('false');
    process.env.EXPO_PUBLIC_FACEBOOK_LOGIN_ENABLED = config['store-testing'].env.EXPO_PUBLIC_FACEBOOK_LOGIN_ENABLED;
    const buttons = <SocialSignInButtons pending={null} disabled={false} onPress={jest.fn()} />;
    const view = render(buttons);
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Continue with Facebook' })).toBeEnabled();
    view.unmount();
    process.env.EXPO_PUBLIC_FACEBOOK_LOGIN_ENABLED = config.production.env.EXPO_PUBLIC_FACEBOOK_LOGIN_ENABLED;
    render(buttons);
    expect(screen.queryByRole('button', { name: 'Continue with Facebook' })).toBeNull();
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_FACEBOOK_LOGIN_ENABLED;
    else process.env.EXPO_PUBLIC_FACEBOOK_LOGIN_ENABLED = previous;
  }
});

it('shows a cold OAuth denial and skips bare launcher links', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    (Linking.getInitialURL as jest.Mock).mockResolvedValueOnce('streakwar://');
    renderHook(useAuth, { wrapper: AuthProvider });
    await act(async () => { emitLink('streakwar://?error=access_denied'); });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith('Sign in failed', expect.stringContaining('email'));
  } finally {
    alert.mockRestore();
  }
});

it('opens one browser for overlapping social taps and reports an active flow error once', async () => {
  (supabase.auth.signInWithOAuth as jest.Mock).mockResolvedValue({ data: { url: 'https://example.invalid/sign-in' }, error: null });
  (WebBrowser.openAuthSessionAsync as jest.Mock).mockImplementationOnce(async () => {
    const url = 'streakwar://?error=access_denied';
    emitLink(url);
    return { type: 'success', url };
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    const { result } = renderHook(useAuth, { wrapper: AuthProvider });
    const [google, duplicate] = await Promise.all([
      result.current.signInWithProvider('google'), result.current.signInWithProvider('facebook'),
    ]);
    expect(google.error?.message).toContain('not completed');
    expect(duplicate.error).toBe(null);
    expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
  } finally {
    alert.mockRestore();
  }
});

function renderAuthScreen(element: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={{
      frame: { x: 0, y: 0, width: 360, height: 800 },
      insets: { top: 0, left: 0, bottom: 0, right: 0 },
    }}>
      <AuthProvider>{element}</AuthProvider>
    </SafeAreaProvider>,
  );
}

it('allows another email login after a connection error', async () => {
  const signin = supabase.auth.signInWithPassword as jest.Mock;
  signin.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ error: null });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    renderAuthScreen(<LoginScreen navigation={{ navigate: jest.fn() } as never} />);
    fireEvent.changeText(screen.getByPlaceholderText('you@example.com'), ' runner@example.com ');
    fireEvent.changeText(screen.getByPlaceholderText('••••••••'), 'sample-password');
    await act(async () => { fireEvent.press(screen.getByText('Sign in')); });
    expect(alert).toHaveBeenCalledWith('Sign in failed', expect.stringContaining('connection'));
    await act(async () => { fireEvent.press(screen.getByText('Sign in')); });
    expect(signin).toHaveBeenCalledTimes(2);
    expect(signin).toHaveBeenLastCalledWith({ email: 'runner@example.com', password: 'sample-password' });
  } finally {
    alert.mockRestore();
  }
});

it('allows retry or sign-out after a password update goes offline', async () => {
  const updateUser = supabase.auth.updateUser as jest.Mock;
  updateUser.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ error: null });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    renderAuthScreen(<ResetPasswordScreen />);
    fireEvent.changeText(screen.getByPlaceholderText('8+ characters'), 'Sample123!');
    fireEvent.changeText(screen.getByPlaceholderText('Repeat your password'), 'Sample123!');
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Update password' })); });
    expect(screen.getByText(/Check your connection/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Update password' })); });
    expect(updateUser).toHaveBeenCalledTimes(2);
    expect(alert).toHaveBeenCalledWith('Password updated', expect.any(String), expect.any(Array));
  } finally {
    alert.mockRestore();
  }
});

it('allows retry after a browser failure and leaves cancellation quiet', async () => {
  (supabase.auth.signInWithOAuth as jest.Mock).mockResolvedValue({ data: { url: 'https://example.invalid/sign-in' }, error: null });
  (WebBrowser.openAuthSessionAsync as jest.Mock)
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce({ type: 'cancel' })
    .mockResolvedValueOnce({ type: 'success', url: 'streakwar://?error=access_denied' })
    .mockResolvedValueOnce({ type: 'success', url: 'streakwar://' });
  const { result } = renderHook(useAuth, { wrapper: AuthProvider });
  expect((await result.current.signInWithProvider('facebook')).error).toBeInstanceOf(Error);
  expect((await result.current.signInWithProvider('facebook')).error).toBeNull();
  expect((await result.current.signInWithProvider('google')).error?.message).toContain('not completed');
  expect((await result.current.signInWithProvider('google')).error?.message).toContain('incomplete');
  expect(supabase.auth.setSession).not.toHaveBeenCalled();
});

it('handles a recovery link with legacy tokens even when the app is opened cold', async () => {
  (Linking.getInitialURL as jest.Mock).mockResolvedValue(
    'streakwar://reset-password#access_token=test-access&refresh_token=test-refresh&type=recovery',
  );
  (supabase.auth.setSession as jest.Mock).mockImplementation(async () => {
    emitAuth('SIGNED_IN', session);
    return { data: { session }, error: null };
  });
  const { result } = renderHook(useAuth, { wrapper: AuthProvider });
  await waitFor(() => expect(result.current.needsPasswordReset).toBe(true));
  expect(supabase.auth.setSession).toHaveBeenCalledWith({
    access_token: 'test-access', refresh_token: 'test-refresh',
  });
  expect(supabase.auth.exchangeCodeForSession).not.toHaveBeenCalled();
});
