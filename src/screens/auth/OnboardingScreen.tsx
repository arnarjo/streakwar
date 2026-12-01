import React from 'react';
import { Image, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/RootNavigator';
import { C, F } from '../../theme';

type Props = { navigation: NativeStackNavigationProp<RootStackParamList, 'Onboarding'> };

export default function OnboardingScreen({ navigation }: Props) {
  const { height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // In very short windows or with large type, keep both actions reachable by scrolling.
  const scrollActions = height - insets.top - insets.bottom < 280 * fontScale;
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

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      <View style={s.frame}>
        <ScrollView
          style={s.scroll}
          contentContainerStyle={s.content}
          bounces={false}
          overScrollMode="never"
        >
          <Text style={s.brand}>STREAK<Text style={s.brandAccent}>WAR</Text></Text>
          <Image
            source={require('../../../assets/streakwar-welcome.jpg')}
            style={s.photo}
            resizeMode="cover"
            accessible={false}
          />

          <View style={s.intro}>
            <Text style={s.title} accessibilityRole="header">Move together.</Text>
            <Text style={s.subtitle}>
              Challenge a friend, log the workouts you enjoy, and see your progress together.
            </Text>
          </View>

          {scrollActions && actions}
        </ScrollView>
        {!scrollActions && actions}
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  frame: {
    flex: 1, width: '100%', maxWidth: 508, alignSelf: 'center', justifyContent: 'center',
    paddingHorizontal: 24, paddingVertical: 16, gap: 22,
  },
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  content: { gap: 22 },
  brand: { color: C.text, fontFamily: F.disp, fontSize: 16, letterSpacing: 2.1 },
  brandAccent: { color: C.primary },
  photo: { width: '100%', height: undefined, aspectRatio: 1.06, maxHeight: 350, borderRadius: 22, backgroundColor: C.surface },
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
    minHeight: 46, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: C.borderAlt, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 10,
  },
  secondaryText: { color: C.text, fontFamily: F.bold, fontSize: 15 },
});
