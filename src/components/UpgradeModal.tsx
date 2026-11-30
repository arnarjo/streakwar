import React, { useRef, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, TouchableOpacity,
  ActivityIndicator, ScrollView, Platform, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { PurchasesPackage } from 'react-native-purchases';
import type { PremiumOffering } from '../hooks/usePremium';
import { C, F } from '../theme';

const FEATURES = [
  { name: 'Daily streak and workout logging', free: 'Included', pro: 'Included' },
  { name: 'Health Connect sync', free: 'Included', pro: 'Included' },
  { name: 'Streak freeze credits', free: 'None', pro: '1 when you join, then 1 per month' },
  { name: 'Challenges you host', free: '2 at a time', pro: 'More at once' },
  { name: 'Participants per challenge', free: 'Up to 50', pro: 'Unlimited' },
  { name: 'Community challenges', free: 'Join', pro: 'Join and publish' },
] as const;
const PLANS = ['yearly', 'monthly'] as const;

interface Props {
  visible: boolean;
  onClose: () => void;
  offering: PremiumOffering;
  onPurchase: (pkg: PurchasesPackage) => Promise<boolean>;
  onRestore: () => Promise<boolean>;
  reason?: string;
  isAlphaPro?: boolean;
  billingAvailable?: boolean;
}

export default function UpgradeModal({
  visible, onClose, offering, onPurchase, onRestore, reason, isAlphaPro = false, billingAvailable = true,
}: Props) {
  const [loading, setLoading] = useState<'monthly' | 'yearly' | 'restore' | null>(null);
  const [preferredPlan, setPreferredPlan] = useState<(typeof PLANS)[number]>('yearly');
  const selected = offering[preferredPlan] ? preferredPlan : PLANS.find(plan => !!offering[plan]);
  const selectedPackage = selected ? offering[selected] : undefined;

  const pending = useRef(false);

  async function handleStoreAction(action: 'purchase' | 'restore') {
    if (!billingAvailable || pending.current || (action === 'purchase' && (!selected || !selectedPackage))) return;
    pending.current = true;
    setLoading(action === 'restore' ? 'restore' : selected!);
    try {
      if (action === 'purchase') {
        if (await onPurchase(selectedPackage!)) onClose();
      } else if (await onRestore()) {
        onClose();
        Alert.alert('Purchases restored', 'Pro is active.');
      } else {
        Alert.alert('Nothing to restore', 'No active subscription was found for this account.');
      }
    } catch {
      Alert.alert(action === 'restore' ? 'Could not restore purchases' : 'Could not complete purchase',
        'Check your store connection and try again.');
    } finally {
      pending.current = false;
      setLoading(null);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={s.container}>
        <View style={s.handle} />
        <View style={s.toolbar}>
          <Text style={s.badge}>STREAKWAR PRO</Text>
          <TouchableOpacity style={s.closeBtn} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close Pro">
            <Text style={s.closeBtnText}>✕</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
          <Text style={s.headline} accessibilityRole="header">
            {isAlphaPro ? 'Pro is included during Alpha' : 'Protect your streak and host bigger challenges'}
          </Text>
          {isAlphaPro
            ? <Text style={s.reason}>Your Alpha access includes one streak freeze credit and the Pro features below.</Text>
            : reason && <Text style={s.reason}>{reason}</Text>}

          <View style={s.comparison}>
            <View style={s.featureRow}>
              <Text style={s.featureName}>Features</Text>
              <Text accessibilityRole="header" style={[s.featureValue, s.columnTitle]}>Free</Text>
              <Text accessibilityRole="header" style={[s.featureValue, s.proValue, s.columnTitle]}>Pro</Text>
            </View>
            {FEATURES.map(feature => {
              const pro = isAlphaPro && feature.name === 'Streak freeze credits' ? '1 for this Alpha' : feature.pro;
              return (
              <View key={feature.name} style={[s.featureRow, s.featureDivider]} accessible
                accessibilityLabel={`${feature.name}. Free: ${feature.free}. Pro: ${pro}.`}>
                <Text style={s.featureName}>{feature.name}</Text>
                <Text style={s.featureValue}>{feature.free}</Text>
                <Text style={[s.featureValue, s.proValue]}>{pro}</Text>
              </View>
              );
            })}
          </View>

          {!billingAvailable ? (!isAlphaPro && (
            <Text style={s.reason}>Use Continue with Google with the account registered for Alpha to access Pro.</Text>
          )) : !selectedPackage ? (
            <View style={s.comingSoon}>
              <Text style={s.comingSoonText}>Pro plans are currently unavailable.</Text>
            </View>
          ) : (
            <>
              <View style={s.plans}>
                {PLANS.map(plan => {
                  const option = offering[plan];
                  if (!option) return null;
                  return (
                    <TouchableOpacity
                      key={plan}
                      style={[s.plan, selected === plan && s.planSelected]}
                      onPress={() => setPreferredPlan(plan)}
                      disabled={!!loading}
                      accessibilityRole="button"
                      accessibilityState={{ selected: selected === plan, disabled: !!loading }}
                    >
                      <Text style={s.planTitle}>{plan === 'yearly' ? 'Yearly' : 'Monthly'}</Text>
                      <Text style={s.planPrice}>{option.product.priceString}</Text>
                      <Text style={s.planSub}>{plan === 'yearly' ? 'per year' : 'per month'}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TouchableOpacity
                style={[s.ctaBtn, loading && { opacity: 0.7 }]}
                onPress={() => handleStoreAction('purchase')}
                disabled={!!loading}
                accessibilityRole="button"
              >
                {loading === selected
                  ? <ActivityIndicator color="#000" />
                  : <Text style={s.ctaBtnText}>
                      Get Pro · {selectedPackage.product.priceString} / {selected === 'yearly' ? 'year' : 'month'}
                    </Text>
                }
              </TouchableOpacity>

              <Text style={s.legal}>
                Subscription renews automatically. Manage or cancel it in {Platform.OS === 'ios'
                  ? 'App Store settings.' : 'Google Play.'}
              </Text>

            </>
          )}
          {billingAvailable && <TouchableOpacity onPress={() => handleStoreAction('restore')} disabled={!!loading} style={s.restoreBtn} accessibilityRole="button">
            {loading === 'restore'
              ? <ActivityIndicator color={C.muted} size="small" />
              : <Text style={s.restoreText}>Restore purchases</Text>
            }
          </TouchableOpacity>}
        </ScrollView>

      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: C.border, alignSelf: 'center', marginTop: 12 },
  scroll: { paddingHorizontal: 24, paddingTop: 16, paddingBottom: 60 },
  badge: { alignSelf: 'center', backgroundColor: C.gold + '20', borderWidth: 1, borderColor: C.gold + '40', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 5, fontSize: 11, fontWeight: '800', color: C.gold, letterSpacing: 1.5 },
  headline: { fontSize: 28, fontFamily: F.disp, color: C.text, lineHeight: 34, marginBottom: 16 },
  reason: { fontSize: 14, color: C.muted, textAlign: 'center', marginBottom: 20, lineHeight: 20 },
  comparison: { marginBottom: 20, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9 },
  featureDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  featureName: { flex: 1.5, color: C.text, fontSize: 13, fontFamily: F.bold },
  featureValue: { flex: 1, color: C.text2, fontSize: 13, lineHeight: 18, fontFamily: F.medium },
  proValue: { flex: 1.2, color: C.celebration },
  columnTitle: { fontSize: 15, fontFamily: F.disp },
  plans: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  plan: { flex: 1, backgroundColor: C.card, borderWidth: 1.5, borderColor: C.border, borderRadius: 14, padding: 14, alignItems: 'center', gap: 4 },
  planSelected: { borderColor: C.primary, backgroundColor: C.primary + '10' },
  planTitle: { fontSize: 14, fontWeight: '700', color: C.text },
  planPrice: { fontSize: 22, fontWeight: '900', color: C.text },
  planSub: { fontSize: 11, color: C.muted },
  ctaBtn: { backgroundColor: C.primary, borderRadius: 16, paddingVertical: 16, paddingHorizontal: 12, alignItems: 'center', marginBottom: 12 },
  ctaBtnText: { fontSize: 16, fontFamily: F.bold, color: C.onPrimary, textAlign: 'center' },
  legal: { fontSize: 11, color: C.muted, textAlign: 'center', lineHeight: 16, marginBottom: 16 },
  restoreBtn: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  restoreText: { color: C.muted, fontSize: 13, fontWeight: '600' },
  comingSoon: { backgroundColor: C.card, borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 20, alignItems: 'center' },
  comingSoonText: { color: C.muted, fontSize: 13, textAlign: 'center', lineHeight: 20 },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24, marginTop: 8 },
  closeBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  closeBtnText: { color: C.muted, fontSize: 14, fontWeight: '700' },
});
