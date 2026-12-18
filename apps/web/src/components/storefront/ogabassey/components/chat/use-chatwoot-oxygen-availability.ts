'use client';

import { useEffect, useState } from 'react';
import { checkOxygenStorefrontAvailability } from '@/components/storefront/ogabassey/pages/checkout/check-oxygen-storefront-availability';
import { isOxygenStorefrontStagingEnabled } from '@/config/oxygen-storefront-staging';
import { subscribeCustomerIdentityChange } from '@/contexts/customer-live-identity';
import { createClient } from '@/lib/supabase/client';

/**
 * Tracks live Oxygen admission for the in-chat bridge, re-checking when the
 * customer signs in while protecting an already-verified handoff from older
 * mount-time availability responses.
 */
export function useChatwootOxygenAvailability({
  checkoutEnabled,
  merchantId,
  activeSlug,
  storeSlug,
  merchantOxygenSetting,
}: {
  checkoutEnabled: boolean;
  merchantId?: string;
  activeSlug?: string;
  storeSlug: string;
  merchantOxygenSetting?: unknown;
}) {
  const [remoteOxygenMerchantId, setRemoteOxygenMerchantId] = useState<
    string | null
  >(null);
  const [handoffOxygenMerchantId, setHandoffOxygenMerchantId] = useState<
    string | null
  >(null);
  const [authRevision, setAuthRevision] = useState(0);

  useEffect(() => {
    const bump = () => setAuthRevision((value) => value + 1);
    const unsubscribeIdentity = subscribeCustomerIdentityChange(bump);
    let unsubscribeAuth = () => {};
    try {
      const { data } = createClient().auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT') setHandoffOxygenMerchantId(null);
        if (event !== 'INITIAL_SESSION' && event !== 'TOKEN_REFRESHED') bump();
      });
      unsubscribeAuth = () => data.subscription.unsubscribe();
    } catch {
      // Ignore auth listener errors in isolated unit-test environments.
    }
    return () => {
      unsubscribeIdentity();
      unsubscribeAuth();
    };
  }, []);

  useEffect(() => {
    if (
      !checkoutEnabled ||
      !merchantId ||
      activeSlug !== storeSlug ||
      isOxygenStorefrontStagingEnabled() ||
      merchantOxygenSetting === false
    ) {
      return;
    }
    let cancelled = false;
    void checkOxygenStorefrontAvailability(merchantId).then((available) => {
      if (!cancelled) {
        setRemoteOxygenMerchantId(available ? merchantId : null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    activeSlug,
    authRevision,
    checkoutEnabled,
    merchantId,
    merchantOxygenSetting,
    storeSlug,
  ]);

  const canOpenOxygen =
    checkoutEnabled &&
    (isOxygenStorefrontStagingEnabled() ||
      (Boolean(merchantId) &&
        activeSlug === storeSlug &&
        merchantOxygenSetting !== false));
  const oxygenEnabled =
    canOpenOxygen &&
    (isOxygenStorefrontStagingEnabled() ||
      remoteOxygenMerchantId === merchantId ||
      handoffOxygenMerchantId === merchantId);

  return {
    canOpenOxygen,
    oxygenEnabled,
    admitHandoff: () => {
      if (merchantId) setHandoffOxygenMerchantId(merchantId);
    },
    refreshAvailability: () => setAuthRevision((value) => value + 1),
  };
}
