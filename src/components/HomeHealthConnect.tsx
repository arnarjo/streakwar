import React from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { format, isToday } from 'date-fns';
import { useHealthSync } from '../hooks/useHealthSync';
import { useNativeConnectPrompt } from '../hooks/useNativeConnectPrompt';
import { C, F } from '../theme';

export function HomeHealthConnect({ userId }: { userId: string }) {
  const { connections, connectionStatus, connectNative, syncing, syncNow, refresh } = useHealthSync(userId);
  const { connecting, requestConnection } = useNativeConnectPrompt(connectNative);
  const connection = connections.find(row => row.provider === 'health_connect' && row.is_active);
  const last = connection?.last_synced_at ? new Date(connection.last_synced_at) : null;

  async function sync() {
    if (await syncNow() === null) {
      Alert.alert('Could not sync', 'Check your Health Connect permissions and internet connection, then try again.');
    }
  }

  if (connectionStatus === 'loading') return <Text style={s.detail}>Checking Health Connect…</Text>;
  if (connectionStatus === 'error') return (
    <View style={s.row}>
      <Text style={[s.detail, s.copy]}>Couldn’t check your Health Connect connection.</Text>
      <TouchableOpacity style={s.action} accessibilityRole="button" onPress={refresh}>
        <Text style={s.actionText}>Try again</Text>
      </TouchableOpacity>
    </View>
  );
  if (!connection) return (
    <View style={s.setup}>
      <Text style={s.detail}>Bring your steps and workouts into StreakWar automatically.</Text>
      <TouchableOpacity accessibilityRole="button" style={[s.action, s.connect]} disabled={connecting} onPress={requestConnection}>
        <Text style={s.actionText}>{connecting ? 'Connecting…' : 'Connect Health Connect'}</Text>
      </TouchableOpacity>
    </View>
  );

  const when = last && Number.isFinite(last.getTime())
    ? format(last, isToday(last) ? "'today at' HH:mm" : "MMM d, yyyy 'at' HH:mm") : null;
  return (
    <View style={s.row}>
      <View style={s.copy}>
        <Text style={s.source}>Health Connect</Text>
        <Text accessibilityLiveRegion="polite" style={s.detail}>{when ? `Last synced ${when}` : 'No successful sync yet'}</Text>
      </View>
      <TouchableOpacity accessibilityRole="button" style={s.action} disabled={syncing || connecting} onPress={sync}>
        <Text style={s.actionText}>{syncing || connecting ? 'Syncing…' : 'Sync now'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 3 },
  copy: { flex: 1, gap: 2 },
  setup: { gap: 5, alignItems: 'flex-start', marginTop: 5 },
  source: { color: C.warmText, fontFamily: F.bold, fontSize: 13 },
  detail: { color: C.warmMuted, fontFamily: F.ui, fontSize: 13, lineHeight: 18 },
  action: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 9 },
  connect: { borderRadius: 12, backgroundColor: C.card, borderWidth: 1, borderColor: C.borderAlt, paddingHorizontal: 14 },
  actionText: { color: C.text, fontFamily: F.bold, fontSize: 14 },
});
