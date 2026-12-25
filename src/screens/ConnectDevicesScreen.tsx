import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Alert, ActivityIndicator, StatusBar, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { useAuth } from '../hooks/useAuth';
import { useHealthSync, PROVIDER_META } from '../hooks/useHealthSync';
import type { ProviderKey } from '../hooks/useHealthSync';
import { useNativeConnectPrompt } from '../hooks/useNativeConnectPrompt';
import { connectStrava, disconnectStrava, isDirectStravaEnabled, syncStrava } from '../lib/strava';
import { formatDistanceToNow } from 'date-fns';

import { C, F } from '../theme';

const HEALTH_CONNECT_SOURCES = [
  {
    label: 'Strava',
    summary: 'Shares time, distance and calories from GPS activities. Set up sharing through Health Connect.',
    setup: 'In Strava for Android, open You → Settings → Manage Apps and Devices → Health Connect. Strava shares limited data through this connection, so an activity may not appear as a workout in StreakWar.',
  },
  {
    label: 'Garmin Connect',
    summary: 'Share supported Garmin activity data on Android 14 or later.',
    setup: 'Open Garmin Connect and enable Health Connect in the app settings. Allow Garmin Connect to share activity data. Then return to StreakWar and tap Sync now.',
  },
  {
    label: 'Fitbit / Google Health',
    summary: 'Share supported activity data from Google Health.',
    setup: 'In Google Health, open Connections → Partner apps and set up Health Connect. Allow sharing for the activity data you want to sync. Then return to StreakWar and tap Sync now.',
  },
  {
    label: 'Samsung Health',
    summary: 'Share steps and workouts from Samsung Health or a Galaxy Watch.',
    setup: 'In Samsung Health, open Settings → Health Connect and allow sharing for steps and workouts. Then return to StreakWar and tap Sync now.',
  },
] as const;

export default function ConnectDevicesScreen() {
  const { profile } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'ConnectDevices'>>();
  const {
    connections, syncing, isConnected, connectNative,
    syncNow, disconnect,
    nativeProvider, refresh
  } = useHealthSync(profile?.id ?? '');

  const [stravaBusy, setStravaBusy] = useState(false);
  const userId = profile?.id ?? '';
  const { connecting, requestConnection } = useNativeConnectPrompt(connectNative);
  const nativeMeta = PROVIDER_META[nativeProvider];

  async function handleStravaConnect() {
    if (!userId || stravaBusy) return;
    setStravaBusy(true);
    try {
      const result = await connectStrava();
      if (result === 'cancelled') return;
      if (result === 'failed') throw new Error('Authorization failed');
      await refresh();
      try {
        await syncStrava(userId);
      } catch {
        Alert.alert('Strava connected', 'The first sync could not finish. StreakWar will try again automatically.');
      }
    } catch {
      Alert.alert('Could not connect Strava', 'Check your Strava permissions and try again.');
    } finally {
      setStravaBusy(false);
    }
  }

  async function handleDisconnect(provider: ProviderKey) {
    Alert.alert(
      `Disconnect ${PROVIDER_META[provider].label}`,
      provider === 'strava'
        ? 'StreakWar will stop syncing Strava and remove imported Strava workouts from your account.'
        : 'Future workouts will no longer be synced automatically.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Disconnect', style: 'destructive', onPress: async () => {
          const disconnected = await (provider === 'strava' ? disconnectStrava(userId) : disconnect(provider))
            .catch(() => false);
          if (!disconnected) Alert.alert('Could not disconnect', 'Please try again.');
          else if (provider === 'strava') await refresh();
        } },
      ]
    );
  }

  async function handleSyncNow() {
    const count = await syncNow();
    if (count === null) {
      Alert.alert('Could not sync', 'Check your device permissions and connection, then try again.');
      return;
    }
    Alert.alert('Sync complete', 'Your latest activity is up to date.');
  }

  const nativeConnected = isConnected(nativeProvider);

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />

      <View style={s.header}>
        <TouchableOpacity style={s.back} onPress={() => navigation.goBack()} accessibilityRole="button">
          <Text style={s.backText}>← Back</Text>
        </TouchableOpacity>
        <Text style={s.title}>Connect Devices</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>

        {/* Explainer */}
        <View style={s.explainer}>
          <Text style={s.explainerEmoji}>⚡</Text>
          <Text style={s.explainerTitle}>Auto-sync your workouts</Text>
          <Text style={s.explainerText}>
            Choose what to share with StreakWar. Use Sync now to check for new activity.
          </Text>
        </View>

        {/* Status */}

        {nativeConnected && (
          <View style={s.statusRow}>
            <View style={s.statusDot} />
            <Text style={s.statusText}>{nativeMeta.label} connected</Text>
            <TouchableOpacity onPress={handleSyncNow} disabled={syncing} style={s.syncNowBtn} accessibilityRole="button">
              {syncing
                ? <ActivityIndicator color={C.primary} size="small" />
                : <Text style={s.syncNowText}>Sync now</Text>
              }
            </TouchableOpacity>
          </View>
        )}

        {/* Native health platform */}
        <Text style={s.sectionLabel}>
          {Platform.OS === 'ios' ? 'APPLE HEALTH' : 'HEALTH CONNECT'}
        </Text>
        <ProviderRow
          icon={nativeMeta.icon}
          label={nativeMeta.label}
          description={
            Platform.OS === 'ios'
              ? 'Syncs workouts from Apple Watch, iPhone, and any app that writes to Health.'
              : 'Syncs workouts from Wear OS, Samsung, and any app that writes to Health Connect.'
          }
          connected={nativeConnected}
          loading={connecting}
          onConnect={requestConnection}
          onDisconnect={() => handleDisconnect(nativeProvider)}
          lastSynced={connections.find(c => c.provider === nativeProvider)?.last_synced_at ?? null}
        />

        {isDirectStravaEnabled() && (
          <ProviderRow
            icon={PROVIDER_META.strava.icon}
            label="Strava"
            description="Connect directly to sync recent workouts to your private activity history."
            connected={isConnected('strava')}
            loading={stravaBusy}
            onConnect={handleStravaConnect}
            onDisconnect={() => handleDisconnect('strava')}
            lastSynced={connections.find(c => c.provider === 'strava')?.last_synced_at ?? null}
          />
        )}

        {Platform.OS === 'android' && (
          <>
            <Text style={s.sourceHeading} accessibilityRole="header">Other activity apps</Text>
            <Text style={s.sourceHelp}>Set up sharing in your activity app. StreakWar reads the data you allow through Health Connect.</Text>
            {HEALTH_CONNECT_SOURCES.map(source => (
              <TouchableOpacity
                key={source.label}
                style={s.sourceRow}
                accessibilityRole="button"
                accessibilityLabel={`Set up ${source.label} with Health Connect`}
                accessibilityHint={source.summary}
                onPress={() => Alert.alert(source.label, source.setup)}
              >
                <View style={s.sourceCopy}>
                  <Text style={s.sourceName}>{source.label}</Text>
                  <Text style={s.sourceHelp}>{source.summary}</Text>
                </View>
                <Text style={s.sourceAction} accessible={false}>Setup ›</Text>
              </TouchableOpacity>
            ))}
            {isConnected('samsung_health') && (
              <TouchableOpacity style={s.syncNowBtn} onPress={() => handleDisconnect('samsung_health')} accessibilityRole="button">
                <Text style={s.syncNowText}>Disconnect old Samsung Health link</Text>
              </TouchableOpacity>
            )}
          </>
        )}

        <View style={s.footnote}>
          <Text style={s.footnoteText}>
            Background sync timing depends on your device and connected services.
          </Text>
        </View>

      </ScrollView>
    </SafeAreaView>
  );
}

function ProviderRow({
  icon, label, description, connected, loading,
  onConnect, onDisconnect, lastSynced,
}: {
  icon: string;
  label: string;
  description: string;
  connected: boolean;
  loading: boolean;
  onConnect?: () => void;
  onDisconnect: () => void;
  lastSynced: string | null;
}) {
  const timeAgo = lastSynced
    ? formatDistanceToNow(new Date(lastSynced), { addSuffix: true })
    : null;

  return (
    <View style={[r.card, connected && r.cardConnected]}>
      <View style={r.left}>
        <Text style={r.icon}>{icon}</Text>
        <View style={{ flex: 1 }}>
          <View style={r.labelRow}>
            <Text style={r.label}>{label}</Text>
            {connected && (
              <View style={r.connectedBadge}>
                <Text style={r.connectedText}>● Connected</Text>
              </View>
            )}
          </View>
          <Text style={r.desc}>{description}</Text>
          {connected && timeAgo && (
            <Text style={r.lastSync}>Last synced {timeAgo}</Text>
          )}
        </View>
      </View>
      <TouchableOpacity
        style={[r.btn, connected ? r.btnDisconnect : r.btnConnect, loading && { opacity: 0.5 }]}
        onPress={connected ? onDisconnect : onConnect}
        disabled={loading}
        accessibilityRole="button"
        accessibilityLabel={`${connected ? 'Disconnect' : 'Connect'} ${label}`}
      >
        {loading
          ? <ActivityIndicator color={connected ? C.error : '#000'} size="small" />
          : <Text style={[r.btnText, connected && { color: C.error }]}>
              {connected ? 'Disconnect' : 'Connect'}
            </Text>
        }
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  back: { minHeight: 48, justifyContent: 'center' },
  backText: { color: C.muted, fontSize: 14, fontWeight: '600', fontFamily: F.medium },
  title: { fontSize: 17, fontWeight: '800', fontFamily: F.disp, color: C.text },
  scroll: { padding: 20, paddingBottom: 60, gap: 0 },

  explainer: {
    backgroundColor: C.primary + '12',
    borderWidth: 1,
    borderColor: C.primary + '30',
    borderRadius: 16,
    padding: 18,
    alignItems: 'center',
    marginBottom: 20,
    gap: 8,
  },
  explainerEmoji: { fontSize: 32 },
  explainerTitle: { fontSize: 17, fontWeight: '800', fontFamily: F.disp, color: C.text },
  explainerText: { fontSize: 13, color: C.muted, textAlign: 'center', lineHeight: 19 },

  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.success + '12',
    borderWidth: 1,
    borderColor: C.success + '30',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 20,
  },
  statusDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.success },
  statusText: { flex: 1, fontSize: 13, color: C.success, fontWeight: '600', fontFamily: F.medium },


  syncNowBtn: { paddingHorizontal: 10, paddingVertical: 4, minHeight: 48, justifyContent: 'center' },
  syncNowText: { color: C.primary, fontSize: 13, fontWeight: '700', fontFamily: F.bold },
  sourceHeading: { color: C.text, fontFamily: F.disp, fontSize: 21, marginTop: 14, marginBottom: 4 },
  sourceHelp: { color: C.muted, fontFamily: F.ui, fontSize: 13, lineHeight: 19 },
  sourceRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border, paddingVertical: 12,
  },
  sourceCopy: { flex: 1, gap: 3 },
  sourceName: { color: C.text, fontFamily: F.bold, fontSize: 15 },
  sourceAction: { color: C.primary, fontFamily: F.bold, fontSize: 13 },

  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    fontFamily: F.bold,
    color: C.muted,
    letterSpacing: 1.5,
    marginBottom: 10,
    marginTop: 4,
  },
  footnote: { marginTop: 20 },
  footnoteText: { fontSize: 11, color: C.muted, lineHeight: 17, textAlign: 'center' },
});

const r = StyleSheet.create({
  card: {
    backgroundColor: C.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
    marginBottom: 10,
    gap: 12,
  },
  cardConnected: { borderColor: C.success + '30' },
  left: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  icon: { fontSize: 24, marginTop: 2 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 3 },
  label: { fontSize: 15, fontWeight: '700', fontFamily: F.bold, color: C.text },
  connectedBadge: {
    backgroundColor: C.success + '20',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  connectedText: { fontSize: 11, color: C.success, fontWeight: '700', fontFamily: F.bold },
  desc: { fontSize: 12, color: C.muted, lineHeight: 17 },
  lastSync: { fontSize: 11, color: C.success, marginTop: 3, fontWeight: '600', fontFamily: F.medium },
  btn: {
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    marginTop: 2,
  },
  btnConnect: { backgroundColor: C.primary },
  btnDisconnect: {
    borderWidth: 1,
    borderColor: C.error + '40',
    backgroundColor: 'transparent',
  },
  btnText: { fontSize: 13, fontWeight: '800', fontFamily: F.disp, color: '#000' },
});
