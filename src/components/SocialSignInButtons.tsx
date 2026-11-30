import React from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, TouchableOpacity } from 'react-native';
import { F } from '../theme';

type Provider = 'google' | 'facebook';
type Props = { pending: Provider | null; disabled: boolean; onPress: (provider: Provider) => void };

export function SocialSignInButtons({ pending, disabled, onPress }: Props) {
  const providers: Provider[] = process.env.EXPO_PUBLIC_FACEBOOK_LOGIN_ENABLED === 'true' ? ['google', 'facebook'] : ['google'];
  return <>{providers.map(provider => {
    const google = provider === 'google';
    const label = google ? 'Continue with Google' : 'Continue with Facebook';
    const busy = pending === provider;
    return (
      <TouchableOpacity key={provider} style={[s.button, google ? s.google : s.facebook]}
        accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ busy, disabled }}
        disabled={disabled} onPress={() => onPress(provider)} activeOpacity={0.8}>
        {busy ? <ActivityIndicator color={google ? '#E3E3E3' : '#fff'} size="small" />
          : google ? <Image accessible={false} source={require('../../assets/google-g.png')} style={s.logo} resizeMode="contain" />
          : <Text accessible={false} style={s.facebookMark}>f</Text>}
        <Text style={[s.label, google && s.googleLabel]}>{label}</Text>
      </TouchableOpacity>
    );
  })}</>;
}

const s = StyleSheet.create({
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, minHeight: 48, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10, marginBottom: 10, borderWidth: 1 },
  google: { backgroundColor: '#131314', borderColor: '#8E918F' },
  facebook: { backgroundColor: '#0866D9', borderColor: '#0866D9' },
  logo: { width: 20, height: 20 },
  facebookMark: { width: 20, textAlign: 'center', fontFamily: F.disp, fontSize: 19, color: '#fff' },
  label: { flexShrink: 1, textAlign: 'center', fontSize: 15, fontFamily: F.medium, color: '#fff' },
  googleLabel: { color: '#E3E3E3' },
});
