import React, { useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, Alert, ActivityIndicator, ScrollView, StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../hooks/useAuth';
import { supabase } from '../../lib/supabase';
import { C, F } from '../../theme';

export default function ResetPasswordScreen() {
  const { signOut } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const updating = useRef(false);
  const [error, setError] = useState('');

  async function handleReset() {
    if (updating.current) return;
    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }

    updating.current = true;
    setLoading(true);
    setError('');

    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setError(updateError.message || 'Failed to update password. Please try again.');
        return;
      }
      setPassword('');
      setConfirm('');
      Alert.alert(
        'Password updated',
        'Your password has been changed. Please sign in with your new password.',
        [{ text: 'Continue', onPress: signOut }],
      );
    } catch {
      setError('Could not update your password. Check your connection and try again.');
    } finally {
      updating.current = false;
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={s.container}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={s.inner} keyboardShouldPersistTaps="handled">
          <Text style={s.logo}>STREAKWAR</Text>
          <Text style={s.title}>Set new password</Text>
          <Text style={s.subtitle}>Choose a strong password for your account.</Text>

          <View style={s.inputGroup}>
            <Text style={s.label}>NEW PASSWORD</Text>
            <View style={s.passwordRow}>
              <TextInput
                style={[s.input, s.passwordInput]}
                placeholder="8+ characters"
                placeholderTextColor={C.dimmed}
                value={password}
                onChangeText={t => { setPassword(t); setError(''); }}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                returnKeyType="next"
              />
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={showPassword ? 'Hide password' : 'Show password'} style={s.eyeBtn} onPress={() => setShowPassword(!showPassword)}>
                <Text style={s.eyeIcon}>{showPassword ? 'Hide' : 'Show'}</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={s.inputGroup}>
            <Text style={s.label}>CONFIRM PASSWORD</Text>
            <TextInput
              style={s.input}
              placeholder="Repeat your password"
              placeholderTextColor={C.dimmed}
              value={confirm}
              onChangeText={t => { setConfirm(t); setError(''); }}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={handleReset}
            />
          </View>

          {error ? <Text style={s.errorText}>{error}</Text> : null}

          <TouchableOpacity
            style={[s.btn, loading && { opacity: 0.6 }]}
            accessibilityRole="button"
            onPress={handleReset}
            disabled={loading}
            activeOpacity={0.85}
          >
            {loading
              ? <ActivityIndicator color="#000" />
              : <Text style={s.btnText}>Update password</Text>
            }
          </TouchableOpacity>
          <TouchableOpacity style={s.cancel} accessibilityRole="button" onPress={signOut} disabled={loading}>
            <Text style={s.cancelText}>Sign out</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  inner: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 48, paddingBottom: 24 },
  cancel: { minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  cancelText: { color: C.text, fontFamily: F.medium, fontSize: 15 },
  logo: { fontSize: 24, fontWeight: '900', color: C.primary, letterSpacing: 4, marginBottom: 28 },
  title: { fontSize: 26, fontWeight: '800', color: C.text, marginBottom: 6 },
  subtitle: { fontSize: 14, color: C.muted2, marginBottom: 32, lineHeight: 20 },
  inputGroup: { marginBottom: 16 },
  label: { fontSize: 11, fontWeight: '700', color: C.muted2, letterSpacing: 1.5, marginBottom: 8 },
  input: {
    backgroundColor: C.bg, borderWidth: 1, borderColor: C.borderAlt, borderRadius: 12,
    paddingHorizontal: 16, paddingVertical: 14, color: C.text, fontSize: 15, flex: 1,
  },
  passwordRow: { flexDirection: 'row', alignItems: 'center' },
  passwordInput: { borderTopRightRadius: 0, borderBottomRightRadius: 0 },
  eyeBtn: {
    backgroundColor: C.bg, borderWidth: 1, borderLeftWidth: 0, borderColor: C.borderAlt,
    borderTopRightRadius: 12, borderBottomRightRadius: 12,
    paddingHorizontal: 14, paddingVertical: 14, justifyContent: 'center',
  },
  eyeIcon: { fontSize: 13, fontFamily: F.bold, color: C.primary },
  errorText: { color: C.error, fontSize: 13, marginBottom: 16, marginLeft: 4 },
  btn: { backgroundColor: C.primary, borderRadius: 14, paddingVertical: 16, alignItems: 'center', marginTop: 8 },
  btnText: { color: '#000', fontSize: 16, fontWeight: '800' },
});
