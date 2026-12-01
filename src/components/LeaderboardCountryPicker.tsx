import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { LeaderboardCountry } from '../hooks/useLocalLeaderboard';
import { supabase } from '../lib/supabase';
import { C, F } from '../theme';

type Props = {
  currentCode?: string;
  onClose: () => void;
  onSelect: (code: string | null) => Promise<void>;
};

const sortKey = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function LeaderboardCountryPicker({ currentCode, onClose, onSelect }: Props) {
  const [countries, setCountries] = useState<LeaderboardCountry[] | null>(null);
  const [query, setQuery] = useState('');
  const [failedLoad, setFailedLoad] = useState(false);
  const [failedSave, setFailedSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const requests = useRef(0);

  const load = useCallback(async () => {
    const request = ++requests.current;
    setFailedLoad(false);
    try {
      const { data, error } = await supabase.rpc('get_leaderboard_countries');
      if (error) throw error;
      if (request === requests.current) setCountries(data ?? []);
    } catch {
      if (request === requests.current) setFailedLoad(true);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { requests.current++; };
  }, [load]);

  async function choose(code: string | null) {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setFailedSave(false);
    try {
      await onSelect(code);
      onClose();
    } catch {
      setFailedSave(true);
      setSaving(false);
      pending.current = false;
    }
  }

  const term = sortKey(query);
  const results = countries?.filter(country => sortKey(country.name).includes(term) || sortKey(country.code) === term) ?? [];

  return (
    <Modal visible animationType="slide" onRequestClose={() => { if (!pending.current) onClose(); }}>
      <SafeAreaView style={s.screen}>
        <View style={s.top}>
          <Text accessibilityRole="header" style={s.heading}>Choose a country</Text>
          <TouchableOpacity accessibilityRole="button" onPress={onClose} disabled={saving} style={s.action}>
            <Text style={s.actionText}>Close</Text>
          </TouchableOpacity>
        </View>
        <Text style={s.copy}>Choose the country or territory you want to represent. Your name and points will appear on its leaderboard.</Text>
        <TextInput style={s.search} value={query} onChangeText={setQuery} placeholder="Search countries"
          placeholderTextColor={C.muted} accessibilityLabel="Search countries" autoCorrect={false} />
        {failedSave && <Text accessibilityLiveRegion="polite" style={s.copy}>Couldn’t save your country. Try again.</Text>}
        {failedLoad ? (
          <TouchableOpacity style={s.action} accessibilityRole="button" onPress={load}>
            <Text style={s.actionText}>Couldn’t load countries. Try again</Text>
          </TouchableOpacity>
        ) : countries === null ? <ActivityIndicator color={C.primary} /> : (
          <FlatList data={results} keyExtractor={country => country.code} keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<Text style={s.copy}>No matching countries</Text>}
            renderItem={({ item }) => (
              <TouchableOpacity style={s.row} onPress={() => choose(item.code)} disabled={saving}
                accessibilityRole="button" accessibilityState={{ selected: currentCode === item.code }}>
                <Text style={[s.country, currentCode === item.code && s.actionText]}>{item.name}</Text>
                {currentCode === item.code && <Text accessible={false} style={s.actionText}>✓</Text>}
              </TouchableOpacity>
            )}
          />
        )}
        {currentCode && <TouchableOpacity accessibilityRole="button" onPress={() => choose(null)} disabled={saving} style={s.action}>
          <Text style={s.actionText}>Leave local leaderboard</Text>
        </TouchableOpacity>}
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg, paddingHorizontal: 20, gap: 12 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 10 },
  heading: { color: C.text, fontFamily: F.disp, fontSize: 23, flex: 1 },
  copy: { color: C.text2, fontFamily: F.ui, fontSize: 14, lineHeight: 20 },
  search: { color: C.text, backgroundColor: C.card, paddingHorizontal: 14, minHeight: 48, borderRadius: 12,
    fontFamily: F.medium, fontSize: 15, borderColor: C.border, borderWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border },
  country: { color: C.text, fontFamily: F.medium, fontSize: 15, flex: 1 },
  action: { minHeight: 44, justifyContent: 'center' },
  actionText: { color: C.primary, fontFamily: F.bold, fontSize: 14 },
});
