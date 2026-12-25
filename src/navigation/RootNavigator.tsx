import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Circle } from 'react-native-svg';
import { useAuth } from '../hooks/useAuth';
import { NetworkError } from '../components/NetworkError';
import { navigationRef } from './navigationRef';
import { C, F } from '../theme';
import type { WorkoutPost } from '../types/database';

export type RootStackParamList = {
  Main:            undefined;
  ChallengeDetail: { challengeId: string; justJoined?: boolean };
  CreateChallenge: undefined;
  LogWorkout:      {
    challengeId?: string;
    challengeName?: string;
    challengeDates?: { start: string; end: string };
    cooperativeGoal?: number;
    editWorkout?: WorkoutPost;
  } | undefined;
  ConnectDevices:  undefined;
  WeeklyRecap:     { week?: string } | undefined;
  ResetPassword:   undefined;
  Onboarding:      undefined;
  Login:           undefined;
  Signup:          undefined;
  Legal:           { document: 'privacy' | 'terms' };
};

export type MainTabParamList = {
  Home:        undefined;
  Challenges:  undefined;
  Leaderboard: undefined;
  Profile:     undefined;
};

import OnboardingScreen      from '../screens/auth/OnboardingScreen';
import LoginScreen           from '../screens/auth/LoginScreen';
import SignupScreen          from '../screens/auth/SignupScreen';
import ResetPasswordScreen   from '../screens/auth/ResetPasswordScreen';

import HomeScreen            from '../screens/HomeScreen';
import ChallengesScreen      from '../screens/ChallengesScreen';
import LeaderboardScreen     from '../screens/LeaderboardScreen';
import ProfileScreen         from '../screens/ProfileScreen';
import ChallengeDetailScreen from '../screens/ChallengeDetailScreen';
import CreateChallengeScreen from '../screens/CreateChallengeScreen';
import LogWorkoutScreen      from '../screens/LogWorkoutScreen';
import ConnectDevicesScreen  from '../screens/ConnectDevicesScreen';
import WeeklyRecapScreen     from '../screens/WeeklyRecapScreen';
import LegalScreen           from '../screens/LegalScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab   = createBottomTabNavigator<MainTabParamList>();

// SVG path data for each tab icon (24×24 viewport, stroke-based)
const TAB_SVG: Record<string, React.ReactNode> = {
  Home: (
    <Path
      d="M3 9.5L12 3l9 6.5V20a1 1 0 01-1 1H14v-5h-4v5H4a1 1 0 01-1-1V9.5z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  Challenges: (
    <>
      <Path
        d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9l-7-7z"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M13 2v7h7" strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M9 13h6M9 17h4" strokeLinecap="round" />
    </>
  ),
  Leaderboard: (
    <>
      <Path d="M12 2l2.4 7.4H22l-6.2 4.5 2.4 7.4L12 17l-6.2 4.3 2.4-7.4L2 9.4h7.6L12 2z" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  Profile: (
    <>
      <Circle cx="12" cy="8" r="4" strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
};

function TabIcon({ name, color }: { name: string; color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8}>
      {TAB_SVG[name] ?? <Circle cx="12" cy="12" r="5" />}
    </Svg>
  );
}

function MainTabs() {
  const { bottom } = useSafeAreaInsets();
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarIcon: ({ color }) => <TabIcon name={route.name} color={color} />,
        tabBarStyle: {
          backgroundColor: C.bg,
          borderTopColor: C.border,
          borderTopWidth: 1,
          height: 60 + Math.max(bottom, 7),
          paddingTop: 5,
          paddingBottom: Math.max(bottom, 7),
        },
        // Capped scaling keeps all four labels the same size; shrinking only covers very narrow phones.
        tabBarLabel: ({ color, children }) => (
          <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={{ color, marginBottom: 2, fontSize: 11, fontFamily: F.medium }}>
            {children}
          </Text>
        ),
        tabBarItemStyle:   { paddingVertical: 4 },
        tabBarActiveTintColor:   C.primary,
        tabBarInactiveTintColor: C.muted,
      })}
    >
      <Tab.Screen name="Home"        component={HomeScreen}        options={{ tabBarAccessibilityLabel: 'Home tab' }} />
      <Tab.Screen name="Challenges"  component={ChallengesScreen}  options={{ tabBarAccessibilityLabel: 'Challenges tab' }} />
      <Tab.Screen name="Leaderboard" component={LeaderboardScreen} options={{ tabBarAccessibilityLabel: 'Leaderboard tab' }} />
      <Tab.Screen name="Profile"     component={ProfileScreen}     options={{ tabBarAccessibilityLabel: 'Profile tab' }} />
    </Tab.Navigator>
  );
}

export default function RootNavigator() {
  const { session, profile, loading, needsPasswordReset, refreshProfile, signOut } = useAuth();

  // Show a blank splash while we resolve both session + profile.
  if (loading) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  if (session && !profile && !needsPasswordReset) {
    return <NetworkError onRetry={refreshProfile} onSignOut={signOut} />;
  }

  return (
    <NavigationContainer ref={navigationRef}>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {needsPasswordReset ? (
          <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} />
        ) : profile ? (
          <>
            <Stack.Screen name="Main"            component={MainTabs} />
            <Stack.Screen name="ChallengeDetail" component={ChallengeDetailScreen} />
            <Stack.Screen name="CreateChallenge" component={CreateChallengeScreen}
              options={{ presentation: 'modal' }} />
            <Stack.Screen name="LogWorkout"      component={LogWorkoutScreen}
              options={{ presentation: 'modal' }} />
            <Stack.Screen name="ConnectDevices"  component={ConnectDevicesScreen} />
            <Stack.Screen name="WeeklyRecap"     component={WeeklyRecapScreen} options={{ headerShown: false }} />
          </>
        ) : (
          <>
            <Stack.Screen name="Onboarding" component={OnboardingScreen} />
            <Stack.Screen name="Login"      component={LoginScreen} />
            <Stack.Screen name="Signup"     component={SignupScreen} />
          </>
        )}
        <Stack.Screen name="Legal" component={LegalScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
