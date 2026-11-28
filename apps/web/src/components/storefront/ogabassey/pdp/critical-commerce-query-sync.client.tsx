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
  const lastSyncedKeyRef = useRef<string | null>(null);
  const syncKey = buildCriticalQuerySyncKey({
    canonicalReset,
    initialOfferId,
    initialVariantSelection,
    routeOfferMissing,
  });

  useLayoutEffect(() => {
    if (!syncQuerySelection || lastSyncedKeyRef.current === syncKey) {
      return;
    }

    lastSyncedKeyRef.current = syncKey;
    syncQuerySelection({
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
    syncQuerySelection,
  ]);

  return null;
}
