import 'react-native-url-polyfill/auto';
import './src/lib/backgroundSync';
import React, { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform, View } from 'react-native';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import RootNavigator from './src/navigation/RootNavigator';
import { usePushNotifications } from './src/hooks/usePushNotifications';
import { navigationRef } from './src/navigation/navigationRef';
import {
  registerBackgroundSync, persistUserId, clearUserId, unregisterBackgroundSync,
  isNativeHealthSyncEnabled, syncHealthConnectOnOpen,
} from './src/lib/backgroundSync';
import { initHealthKit, teardownHealthKit } from './src/lib/healthKit';
import { syncStrava } from './src/lib/strava';
import { AuthProvider, useAuth } from './src/hooks/useAuth';
import { logger } from './src/lib/logger';
import { C } from './src/theme';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';

SplashScreen.preventAutoHideAsync();

function AppInner() {
  const { session, initialized, needsPasswordReset } = useAuth();
  const userId = needsPasswordReset ? undefined : session?.user.id;
  const backgroundTask = useRef(Promise.resolve());

  useEffect(() => {
    if (!initialized) return;
    backgroundTask.current = backgroundTask.current.then(async () => {
      if (userId) {
        await persistUserId(userId);
        await registerBackgroundSync();
        if (Platform.OS === 'ios' && await isNativeHealthSyncEnabled(userId)) {
          await initHealthKit(userId);
        }
      } else {
        teardownHealthKit();
        await Promise.all([clearUserId(), unregisterBackgroundSync()]);
      }
    }).catch(error => logger.warn('[App] could not update health sync', error));
  }, [initialized, userId]);

  useEffect(() => {
    if (!initialized || !userId) return;
    const sync = () => {
      if (Platform.OS === 'android') {
        void syncHealthConnectOnOpen(userId).catch(error => logger.warn('[App] Health Connect sync failed', error));
      }
      void syncStrava(userId).catch(() => logger.warn('[App] Strava sync failed'));
    };
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') sync();
    });
    if (AppState.currentState === 'active') sync();
    return () => listener.remove();
  }, [initialized, userId]);

  usePushNotifications(userId ?? '', navigationRef);

  return (
    <>
      <StatusBar style="light" />
      <RootNavigator />
    </>
  );
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular: require('@expo-google-fonts/inter/Inter_400Regular.ttf'),
    Inter_500Medium: require('@expo-google-fonts/inter/Inter_500Medium.ttf'),
    Inter_700Bold: require('@expo-google-fonts/inter/Inter_700Bold.ttf'),
    Inter_800ExtraBold: require('@expo-google-fonts/inter/Inter_800ExtraBold.ttf'),
  });

  const onLayout = useCallback(async () => {
    if (fontsLoaded || fontError) {
      await SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) return null;

  return (
    <View style={{ flex: 1 }} onLayout={onLayout}>
      <ErrorBoundary>
        <SafeAreaProvider>
          <SafeAreaView edges={['left', 'right']} style={{ flex: 1, backgroundColor: C.bg }}>
            <AuthProvider>
              <AppInner />
            </AuthProvider>
          </SafeAreaView>
        </SafeAreaProvider>
      </ErrorBoundary>
    </View>
  );
}
