import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import type { useHealthSync } from './useHealthSync';
import { openHealthConnectPermissions } from '../lib/healthConnect';

export function useNativeConnectPrompt(connectNative: ReturnType<typeof useHealthSync>['connectNative']) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [connecting, setConnecting] = useState(false);
  const awaitingHCReturn = useRef(false);
  const mounted = useRef(true);
  const busy = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      awaitingHCReturn.current = false;
    };
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', async state => {
      if (state !== 'active' || !awaitingHCReturn.current) return;
      awaitingHCReturn.current = false;
      try {
        const result = await connectNative(true);
        if (mounted.current) Alert.alert(result.success ? 'Connected' : 'Could not connect', result.message);
      } catch {
        if (mounted.current) Alert.alert('Could not connect', 'Check your connection and try again.');
      } finally {
        busy.current = false;
        if (mounted.current) setConnecting(false);
      }
    });
    return () => sub.remove();
  }, [connectNative]);

  async function handleNativeConnect() {
    if (!mounted.current || busy.current) return;
    busy.current = true;
    setConnecting(true);
    let openedSettings = false;
    try {
      const result = await connectNative();
      if (!mounted.current) return;
      if (result.needsPermissions && Platform.OS === 'android') {
        awaitingHCReturn.current = true;
        openedSettings = await openHealthConnectPermissions();
        if (openedSettings) return;
        awaitingHCReturn.current = false;
      }
      Alert.alert(result.success ? 'Connected' : 'Could not connect', result.message);
    } catch {
      awaitingHCReturn.current = false;
      if (mounted.current) Alert.alert('Could not connect', 'Check your connection and try again.');
    } finally {
      if (!openedSettings) {
        busy.current = false;
        if (mounted.current) setConnecting(false);
      }
    }
  }

  function requestConnection() {
    if (busy.current) return;
    Alert.alert(
      'Share imported workouts?',
      'StreakWar uses exercise, step, distance and active calorie data you allow to track your progress. Workouts entered in challenges can be seen by challenge participants and on public challenge feeds.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Privacy Policy', onPress: () => navigation.navigate('Legal', { document: 'privacy' }) },
        { text: 'Continue', onPress: handleNativeConnect },
      ],
    );
  }

  return { connecting, requestConnection };
}
