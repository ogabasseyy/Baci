import type { CustomerInfo, PurchasesPackage } from 'react-native-purchases';
import { create } from 'zustand';
import {
  getRuntimePlatform,
  isRuntimePlatform,
  selectRuntimePlatform,
} from '@/config/runtime-platform';
import { captureAdminException } from '@/services/analytics-core';
import { configureRevenueCatDevelopmentLogging } from './revenueCatDevelopmentLogging';
import {
  buildRevenueCatExceptionMetadata,
  formatRevenueCatUserError,
  isProFromInfo,
  type PurchasesModule,
  REVENUECAT_INITIAL_STATE,
  REVENUECAT_READY_INIT_STATE,
  type RevenueCatFailureStage,
  type RevenueCatState,
  resolveInitialRevenueCatResults,
  shouldSkipNativePurchasesOnDevelopmentSimulator,
} from './revenueCatStore.helpers';

// 2026 Best Practice: Dynamic imports for native modules to prevent evaluation-time crashes
let Purchases: PurchasesModule | null = null;
let hasConfiguredNativeSdk = false;
let initializationGeneration = 0;
let customerInfoVersion = 0;

const loadNativeModules = async () => {
  if (isRuntimePlatform('web')) return;
  try {
    const purchasesModule = await import('react-native-purchases');
    Purchases = purchasesModule.default as unknown as PurchasesModule;
  } catch (e) {
    console.debug('[RevenueCat] Native module ignored or failed to load:', e);
  }
};

loadNativeModules();

// Keep static property access for Expo env inlining
const API_KEY_IOS = process.env.EXPO_PUBLIC_REVENUECAT_API_KEY_IOS?.trim();
const API_KEY_ANDROID =
  process.env.EXPO_PUBLIC_REVENUECAT_API_KEY_ANDROID?.trim();

// Note: addCustomerInfoUpdateListener returns void in react-native-purchases v10+
let activeCustomerInfoListener: ((info: CustomerInfo) => void) | null = null;
let customerInfoListenerRemove: (() => void) | undefined | null = null;

function detachCustomerInfoListener(purchasesRef: PurchasesModule | null) {
  if (typeof customerInfoListenerRemove === 'function') {
    customerInfoListenerRemove();
  }
  if (
    activeCustomerInfoListener &&
    typeof purchasesRef?.removeCustomerInfoUpdateListener === 'function'
  ) {
    purchasesRef.removeCustomerInfoUpdateListener(activeCustomerInfoListener);
  }
  customerInfoListenerRemove = null;
  activeCustomerInfoListener = null;
}

function reportRevenueCatFailure(
  stage: RevenueCatFailureStage,
  error: unknown,
  platform: string
) {
  const { details, exception, properties } = buildRevenueCatExceptionMetadata(
    stage,
    error,
    platform
  );
  console.warn(`[RevenueCat] ${stage} failed:`, { ...details, platform });
  captureAdminException(exception, properties);
}

export const useRevenueCatStore = create<RevenueCatState>((set, get) => {
  const isStaleInitialization = (generation: number) =>
    generation !== initializationGeneration || !get().isInitializing;

  const finishInitializationError = (
    stage: RevenueCatFailureStage,
    error: unknown,
    platform: string,
    generation: number
  ) => {
    reportRevenueCatFailure(stage, error, platform);
    if (isStaleInitialization(generation)) return;
    set({
      ...REVENUECAT_READY_INIT_STATE,
      error: formatRevenueCatUserError(stage, error),
    });
  };

  const finishActionError = (
    stage: 'purchase' | 'restore',
    error: unknown,
    platform: string
  ) => {
    reportRevenueCatFailure(stage, error, platform);
    const message = formatRevenueCatUserError(stage, error);
    set({ error: message, isLoading: false });
    return message;
  };

  return {
    ...REVENUECAT_INITIAL_STATE,

    initialize: async () => {
      if (get().isInitializing || get().isInitialized) return;

      const currentGeneration = ++initializationGeneration;
      set({ isLoading: true, error: null, isInitializing: true });
      const runtimePlatform = getRuntimePlatform();
      const failInit = (stage: RevenueCatFailureStage, err: unknown) =>
        finishInitializationError(
          stage,
          err,
          runtimePlatform,
          currentGeneration
        );

      try {
        const shouldSkip =
          await shouldSkipNativePurchasesOnDevelopmentSimulator();
        if (isStaleInitialization(currentGeneration)) return;
        if (shouldSkip) {
          set(REVENUECAT_READY_INIT_STATE);
          return;
        }

        if (!Purchases) await loadNativeModules();
        if (isStaleInitialization(currentGeneration)) return;

        const apiKey = selectRuntimePlatform({
          ios: API_KEY_IOS,
          android: API_KEY_ANDROID,
          default: null,
        });

        if (!apiKey) {
          failInit(
            'configure',
            new Error(`Missing API Key for ${runtimePlatform}`)
          );
          return;
        }

        const purchasesRef = Purchases;
        if (isRuntimePlatform('web') || !purchasesRef) {
          console.warn(
            '[RevenueCat] Purchases module not available on this platform'
          );
          if (isRuntimePlatform('web')) {
            set(REVENUECAT_READY_INIT_STATE);
          } else {
            failInit('configure', new Error('Purchases module unavailable'));
          }
          return;
        }

        try {
          const alreadyConfigured =
            typeof purchasesRef.isConfigured === 'function'
              ? await purchasesRef.isConfigured()
              : hasConfiguredNativeSdk;
          if (isStaleInitialization(currentGeneration)) return;

          if (!alreadyConfigured) {
            configureRevenueCatDevelopmentLogging(purchasesRef);
            purchasesRef.configure({ apiKey });
            hasConfiguredNativeSdk = true;
          }
        } catch (configureError: unknown) {
          failInit('configure', configureError);
          return;
        }

        if (isStaleInitialization(currentGeneration)) return;

        detachCustomerInfoListener(purchasesRef);
        const listener = (newInfo: CustomerInfo) => {
          customerInfoVersion += 1;
          set({ customerInfo: newInfo, isPro: isProFromInfo(newInfo) });
        };
        activeCustomerInfoListener = listener;
        customerInfoListenerRemove =
          purchasesRef.addCustomerInfoUpdateListener(listener);

        const preFetchCustomerInfoVersion = customerInfoVersion;
        const [customerInfoResult, offeringsResult] = await Promise.allSettled([
          purchasesRef.getCustomerInfo(),
          purchasesRef.getOfferings(),
        ]);

        if (isStaleInitialization(currentGeneration)) return;

        const resolved = resolveInitialRevenueCatResults({
          customerInfoResult,
          fallbackCustomerInfo: get().customerInfo,
          fallbackIsPro: get().isPro,
          offeringsResult,
          onFailure: reportRevenueCatFailure,
          platform: runtimePlatform,
          preserveExistingCustomerInfo:
            customerInfoVersion !== preFetchCustomerInfoVersion,
        });

        set({
          ...resolved,
          isLoading: false,
          isInitializing: false,
          isInitialized: true,
        });
      } catch (e: unknown) {
        failInit('configure', e);
      }
    },

    purchasePackage: async (pack: PurchasesPackage) => {
      const platform = getRuntimePlatform();
      try {
        set({ isLoading: true, error: null });
        if (!Purchases) {
          const error = finishActionError(
            'purchase',
            new Error('Purchases not initialized'),
            platform
          );
          return { error, status: 'error' };
        }

        const { customerInfo } = await Purchases.purchasePackage(pack);
        const isPro = isProFromInfo(customerInfo);

        customerInfoVersion += 1;
        set({ customerInfo, isPro, isLoading: false });
        return { isPro, status: 'success' };
      } catch (e: unknown) {
        console.debug('[RevenueCat] Purchase interaction:', e);
        const { userCancelled } = (e ?? {}) as { userCancelled?: boolean };
        if (!userCancelled) {
          const error = finishActionError('purchase', e, platform);
          return { error, status: 'error' };
        }
        set({ isLoading: false });
        return { status: 'cancelled' };
      }
    },

    restorePurchases: async () => {
      const platform = getRuntimePlatform();
      try {
        set({ isLoading: true, error: null });
        if (!Purchases) {
          const error = finishActionError(
            'restore',
            new Error('Purchases not initialized'),
            platform
          );
          return { error, status: 'error' };
        }
        const customerInfo = await Purchases.restorePurchases();
        const isPro = isProFromInfo(customerInfo);

        customerInfoVersion += 1;
        set({ customerInfo, isPro, isLoading: false });
        return { isPro, status: 'success' };
      } catch (e: unknown) {
        console.debug('[RevenueCat] Restore notice:', e);
        const error = finishActionError('restore', e, platform);
        return { error, status: 'error' };
      }
    },

    reload: async () => {
      if (get().isInitializing) return;
      set({ isInitialized: false, isInitializing: false, error: null });
      await get().initialize();
    },

    cleanup: () => {
      initializationGeneration += 1;
      customerInfoVersion += 1;
      detachCustomerInfoListener(Purchases);
      // Keep hasConfiguredNativeSdk intact; the native singleton remains configured.
      set(REVENUECAT_INITIAL_STATE);
    },
  };
});
