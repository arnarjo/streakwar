import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { C } from '../theme';

export function NetworkError({ onRetry, onSignOut }: { onRetry: () => void; onSignOut: () => void }) {
  return (
    <View style={s.container}>
      <Text style={s.emoji}>📡</Text>
      <Text style={s.title}>Could not load your profile</Text>
      <Text style={s.msg}>Try again to load your account.</Text>
      <TouchableOpacity style={s.btn} onPress={onRetry} accessibilityRole="button">
        <Text style={s.btnText}>Try again</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={onSignOut} accessibilityRole="button">
        <Text style={s.signOut}>Sign out</Text>
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emoji: { fontSize: 48, marginBottom: 16 },
  title: { fontSize: 20, fontWeight: '800', color: C.text, marginBottom: 8 },
  msg: { fontSize: 14, color: C.dimmed, textAlign: 'center', marginBottom: 24 },
  btn: { backgroundColor: C.primary, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 },
  signOut: { color: C.text, marginTop: 16, padding: 12 },
  btnText: { color: '#000', fontWeight: '800', fontSize: 15 },
});
