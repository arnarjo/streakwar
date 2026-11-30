import { useState, useCallback } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';

// Lazy-load native module so the app doesn't crash if it's not linked in this build
let Purchases: typeof import('react-native-purchases').default | null = null;
try { Purchases = require('react-native-purchases').default; } catch {}
type PurchasesPackage = import('react-native-purchases').PurchasesPackage;

const ENTITLEMENT_PRO = 'pro';

// Driven by env var — defaults to false. Set EXPO_PUBLIC_TESTING_MODE=true in .env.local only.
const TESTING_MODE = process.env.EXPO_PUBLIC_TESTING_MODE === 'true';
const ALPHA_BUILD = process.env.EXPO_PUBLIC_ALPHA_BUILD === 'true';
const EMPTY_OFFERING: PremiumOffering = { monthly: null, yearly: null };

const RC_API_KEY = Platform.select({
  ios:     process.env.EXPO_PUBLIC_REVENUECAT_API_KEY_IOS     ?? '',
  android: process.env.EXPO_PUBLIC_REVENUECAT_API_KEY_ANDROID ?? '',
  default: '',
})!;

let configured = false;
let requestedUser: string | null = null;
let identityReady = Promise.resolve();

const RC_KEY_VALID = RC_API_KEY.startsWith('appl_') || RC_API_KEY.startsWith('goog_') || RC_API_KEY.startsWith('test_');

function setStoreUser(userId: string | null) {
  if (ALPHA_BUILD || requestedUser === userId || !Purchases || !RC_KEY_VALID) return;
  requestedUser = userId;
  const store = Purchases;
  identityReady = identityReady.then(async () => {
    if (userId) {
      if (configured) await store.logIn(userId);
      else {
        store.configure({ apiKey: RC_API_KEY, appUserID: userId });
        configured = true;
      }
    } else if (configured && !(await store.isAnonymous())) {
      await store.logOut();
    }
  }).catch(() => { if (requestedUser === userId) requestedUser = null; });
}

export const configurePurchases = (userId: string) => setStoreUser(userId);
export const logOutPurchases = () => setStoreUser(null);

async function storeFor(userId: string) {
  await identityReady;
  if (!Purchases || !userId || requestedUser !== userId || await Purchases.getAppUserID() !== userId) {
    throw new Error('Store unavailable');
  }
  return Purchases;
}

export interface PremiumOffering {
  monthly: PurchasesPackage | null;
  yearly:  PurchasesPackage | null;
}

export function usePremium(userId: string) {
  const [paid, setPaid] = useState<{ userId: string; active: boolean } | null>(null);
  const [offering, setOffering] = useState<PremiumOffering>(EMPTY_OFFERING);
  const [alpha, setAlpha] = useState<{ userId: string; eligible: boolean; freezeAvailable: boolean } | null>(null);
  const isAlphaPro = alpha?.userId === userId && alpha.eligible;
  const billingAvailable = !ALPHA_BUILD && !isAlphaPro;

  const refreshAlpha = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase.rpc('my_alpha_pro');
    if (error) return;
    setAlpha({ userId, eligible: data?.enabled === true, freezeAvailable: data?.freeze_available === true });
  }, [userId]);

  useFocusEffect(useCallback(() => {
    let active = true;
    if (!userId) return;
    if (ALPHA_BUILD) void refreshAlpha().catch(() => {});
    configurePurchases(userId);
    void (async () => {
      const { data } = await supabase.from('profiles').select('is_pro, pro_expires_at').eq('id', userId).single();
      if (active && data) setPaid({
        userId,
        active: !!data.is_pro && (!data.pro_expires_at || new Date(data.pro_expires_at) > new Date()),
      });
    })().catch(() => {});
    if (!ALPHA_BUILD) {
      void storeFor(userId).then(store => store.getOfferings()).then(({ current }) => {
        if (active) setOffering({ monthly: current?.monthly ?? null, yearly: current?.annual ?? null });
      }).catch(() => { if (active) setOffering(EMPTY_OFFERING); });
    }
    return () => { active = false; };
  }, [userId, refreshAlpha]));

  async function purchase(pkg: PurchasesPackage): Promise<boolean> {
    if (!billingAvailable) return false;
    const store = await storeFor(userId);
    try {
      const { customerInfo } = await store.purchasePackage(pkg);
      if (!customerInfo.entitlements.active[ENTITLEMENT_PRO]) throw new Error('Entitlement unavailable');
      setPaid({ userId, active: true });
      return true;
    } catch (error) {
      if (error && typeof error === 'object' && 'userCancelled' in error && error.userCancelled === true) return false;
      throw error;
    }
  }

  async function restore(): Promise<boolean> {
    if (!billingAvailable) return false;
    const store = await storeFor(userId);
    const info = await store.restorePurchases();
    const pro = !!info.entitlements.active[ENTITLEMENT_PRO];
    setPaid({ userId, active: pro });
    return pro;
  }

  const hasPaidPro = paid?.userId === userId && paid.active;
  return {
    isPro: (__DEV__ && TESTING_MODE) || hasPaidPro || isAlphaPro,
    hasPaidPro,
    isAlphaPro,
    alphaFreezeAvailable: isAlphaPro && alpha.freezeAvailable,
    refreshAlpha,
    billingAvailable,
    offering,
    purchase,
    restore,
    FREE_MAX_CHALLENGES: 2,
  };
}
