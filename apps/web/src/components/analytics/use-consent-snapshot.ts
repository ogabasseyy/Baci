'use client';

import { useSyncExternalStore } from 'react';

const CONSENT_STORAGE_KEY = 'baci-cookie-consent';
const getDeniedConsentSnapshot = () => false;

function subscribeToConsentUpdates(onChange: () => void): () => void {
  const handleStorage = (event: Event) => {
    if (
      !('key' in event) ||
      event.key === null ||
      event.key === CONSENT_STORAGE_KEY
    ) {
      onChange();
    }
  };
  window.addEventListener('storage', handleStorage);
  window.addEventListener('cookie-consent-updated', onChange);
  return () => {
    window.removeEventListener('storage', handleStorage);
    window.removeEventListener('cookie-consent-updated', onChange);
  };
}

/**
 * Subscribes a pixel component to consent updates across same-tab custom events
 * and cross-tab storage writes while staying denied during SSR hydration.
 */
export function useConsentSnapshot(getSnapshot: () => boolean): boolean {
  return useSyncExternalStore(
    subscribeToConsentUpdates,
    getSnapshot,
    getDeniedConsentSnapshot
  );
}
