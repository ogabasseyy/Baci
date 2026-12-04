'use client';

import { lazy, Suspense } from 'react';
import { useCookieConsentController } from './use-cookie-consent-controller';

const CookieConsentDialog = lazy(() =>
  import('./cookie-consent').then(({ CookieConsentDialog }) => ({
    default: CookieConsentDialog,
  }))
);

/** Listen for prompt activation without fetching the dialog during startup. */
export function DeferredCookieConsent() {
  const controller = useCookieConsentController();

  if (!controller.isVisible) return null;

  return (
    <Suspense fallback={null}>
      <CookieConsentDialog {...controller} />
    </Suspense>
  );
}
