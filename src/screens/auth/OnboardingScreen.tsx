import React, { useState } from 'react';
import { Image, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/RootNavigator';
import { C, F } from '../../theme';

type Props = { navigation: NativeStackNavigationProp<RootStackParamList, 'Onboarding'> };
const MIN_PHOTO = 96;

export default function OnboardingScreen({ navigation }: Props) {
  const { width, height, fontScale } = useWindowDimensions();
  // The photo gives up height first so the title and subtitle stay visible on small screens with large type.
  // If only a sliver of photo would fit, drop it and scroll instead (keyed to the window so rotation re-checks).
  const size = `${width}x${height}@${fontScale}`;
  const [scrollAt, setScrollAt] = useState('');
  const scroll = scrollAt === size;
  const photoHeight = Math.min(350, (Math.min(width, 508) - 48) / 1.06);
  const actions = (
    <View style={s.actions}>
      <TouchableOpacity
        style={s.primary}
        onPress={() => navigation.navigate('Signup')}
        accessibilityRole="button"
        activeOpacity={0.85}
      >
        <Text style={s.primaryText}>Create account</Text>
        <Text style={s.primaryArrow} accessible={false}>→</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={s.secondary}
        onPress={() => navigation.navigate('Login')}
        accessibilityRole="button"
        accessibilityLabel="Already have an account? Sign in"
        activeOpacity={0.75}
      >
        <Text style={s.secondaryText}>Sign in</Text>
      </TouchableOpacity>
    </View>
  );

  const content = (
    <>
      <Text style={s.brand}>STREAK<Text style={s.brandAccent}>WAR</Text></Text>
      {!scroll && (
        <Image
          source={require('../../../assets/streakwar-welcome.jpg')}
          style={[s.photo, { height: photoHeight }]}
          resizeMode="cover"
          accessible={false}
          onLayout={e => { if (e.nativeEvent.layout.height < MIN_PHOTO) setScrollAt(size); }}
        />
      )}

      <View style={s.intro}>
        <Text style={s.title} accessibilityRole="header">Move together.</Text>
        <Text style={s.subtitle}>
          Challenge a friend, log the workouts you enjoy, and see your progress together.
        </Text>
      </View>

      {actions}
    </>
  );

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      {scroll ? (
        <ScrollView contentContainerStyle={[s.frame, s.grow]} bounces={false} overScrollMode="never">
          {content}
        </ScrollView>
      ) : (
        <View style={[s.frame, s.fill]}>{content}</View>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  frame: {
    width: '100%', maxWidth: 508, alignSelf: 'center', justifyContent: 'center',
    paddingHorizontal: 24, paddingVertical: 16, gap: 22,
  },
  fill: { flex: 1 },
  grow: { flexGrow: 1 },
  brand: { color: C.text, fontFamily: F.disp, fontSize: 16, letterSpacing: 2.1 },
  brandAccent: { color: C.primary },
  // flexShrink: only the photo gives way when the screen is short; cover crops instead of distorting.
  photo: { width: '100%', flexShrink: 1, minHeight: 0, borderRadius: 22, backgroundColor: C.surface },
  intro: { gap: 8 },
  title: { color: C.text, fontFamily: F.disp, fontSize: 43, letterSpacing: -1.6 },
  subtitle: { color: C.muted, fontFamily: F.ui, fontSize: 16, lineHeight: 24, maxWidth: 360 },
  actions: { gap: 8 },
  primary: {
    minHeight: 54, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 12, borderRadius: 14, backgroundColor: C.primary, paddingHorizontal: 17, paddingVertical: 12,
  },
  primaryText: { color: C.onPrimary, fontFamily: F.bold, fontSize: 16, flex: 1 },
  primaryArrow: { color: C.onPrimary, fontFamily: F.bold, fontSize: 22 },
  secondary: {
    minHeight: 48, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: C.borderAlt, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 10,
  },
  secondaryText: { color: C.text, fontFamily: F.bold, fontSize: 15 },
});
