'use client';

import { useContext, useLayoutEffect, useRef } from 'react';
import { buildCriticalQuerySyncKey } from './critical-commerce-query-sync-key';
import {
  type OgabasseyPdpCriticalQuerySelectionSync,
  OgabasseyPdpCriticalQuerySyncContext,
} from './critical-commerce-state-context.client';

/**
 * Synchronizes Suspense-resolved PDP query parameters (?offer_id, variant
 * deep links, canonical resets) into the critical commerce provider.
 */
export function OgabasseyPdpCriticalQuerySync({
  canonicalReset,
  initialOfferId,
  initialVariantSelection,
  routeOfferMissing,
}: OgabasseyPdpCriticalQuerySelectionSync) {
  const syncQuerySelection = useContext(OgabasseyPdpCriticalQuerySyncContext);
  const syncQuerySelectionRef = useRef(syncQuerySelection);
  const lastSyncedKeyRef = useRef<string | null>(null);
  const syncKey = buildCriticalQuerySyncKey({
    canonicalReset,
    initialOfferId,
    initialVariantSelection,
    routeOfferMissing,
  });

  useLayoutEffect(() => {
    syncQuerySelectionRef.current = syncQuerySelection;
  });

  useLayoutEffect(() => {
    if (
      !syncQuerySelectionRef.current ||
      lastSyncedKeyRef.current === syncKey
    ) {
      return;
    }

    lastSyncedKeyRef.current = syncKey;
    syncQuerySelectionRef.current({
      canonicalReset,
      initialOfferId,
      initialVariantSelection,
      routeOfferMissing,
    });
  }, [
    canonicalReset,
    initialOfferId,
    initialVariantSelection,
    routeOfferMissing,
    syncKey,
  ]);

  useLayoutEffect(() => {
    return () => {
      // When Suspense suspends the resolved query synchronizer for a client-side
      // navigation, re-arm the provider's pending gate until the next stream lands.
      lastSyncedKeyRef.current = null;
      syncQuerySelectionRef.current?.({ pending: true });
    };
  }, []);

  return null;
}
