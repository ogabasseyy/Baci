import { useEffect, useState, useSyncExternalStore } from 'react';
import { isQuizMobileAdsAvailable } from '@/components/quiz/is-quiz-mobile-ads-available';
import { attAuthorizationGate } from '@/lib/att-authorization-gate';
import { initializeQuizMobileAds } from '@/services/initialize-quiz-mobile-ads';
import { useCustomerAgeVerified } from './use-customer-age-verified';

export interface MobileAdsReadiness {
  /** UMP consent resolved and the shopper can be served ads. */
  canRequestAds: boolean;
  /** Consent + SDK initialization settled (either way). */
  initialized: boolean;
}

interface UseMobileAdsReadinessOptions {
  /**
   * Optional override for 18+ verification. When omitted, resolves reactively
   * from the signed-in customer's stored date of birth so verified 18+ shoppers
   * never overwrite the SDK back to under-age mode.
   */
  ageVerified?: boolean;
  /** Build-time placement gate (e.g. `EXPO_PUBLIC_MOBILE_ADS_ENABLED`). */
  enabled: boolean;
}

const NOT_READY: MobileAdsReadiness = {
  canRequestAds: false,
  initialized: false,
};

/**
 * Shared consent readiness for the general ad placements (banners and
 * interstitials outside the quiz rewarded flow). Waits for any active iOS ATT
 * prompt to settle, gathers UMP consent once, applies the appropriate age/rating
 * request configuration, and initializes the native SDK. Render nothing until
 * `canRequestAds` is true.
 */
export function useMobileAdsReadiness({
  ageVerified,
  enabled,
}: UseMobileAdsReadinessOptions): MobileAdsReadiness {
  const customerAgeVerified = useCustomerAgeVerified();
  const isAttPending = useSyncExternalStore(
    attAuthorizationGate.subscribe,
    attAuthorizationGate.isPending,
    attAuthorizationGate.isPending
  );
  const resolvedAgeVerified = ageVerified ?? customerAgeVerified;
  const [readiness, setReadiness] = useState<MobileAdsReadiness>(NOT_READY);

  useEffect(() => {
    if (!enabled || isAttPending || !isQuizMobileAdsAvailable()) {
      setReadiness(NOT_READY);
      return;
    }
    setReadiness(NOT_READY);
    const controller = new AbortController();
    void initializeQuizMobileAds(controller.signal, {
      ageVerified: resolvedAgeVerified,
    })
      .then((result) => {
        if (!controller.signal.aborted) {
          setReadiness({
            canRequestAds: result.canRequestAds,
            initialized: true,
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setReadiness({ canRequestAds: false, initialized: true });
        }
      });
    return () => {
      controller.abort();
    };
  }, [enabled, isAttPending, resolvedAgeVerified]);

  return !enabled || isAttPending ? NOT_READY : readiness;
}
