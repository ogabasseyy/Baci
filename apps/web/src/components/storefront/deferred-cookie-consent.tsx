'use client';

import { lazy, Suspense, useEffect, useState } from 'react';

const CookieConsent = lazy(() =>
  import('./cookie-consent').then(({ CookieConsent }) => ({
    default: CookieConsent,
  }))
);

/** The controller already delays showing the prompt until after navigation. */
export function DeferredCookieConsent() {
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    let afterPaint = 0;
    const beforePaint = requestAnimationFrame(() => {
      afterPaint = requestAnimationFrame(() => setPainted(true));
    });
    return () => {
      cancelAnimationFrame(beforePaint);
      cancelAnimationFrame(afterPaint);
    };
  }, []);

  if (!painted) return null;
  return (
    <Suspense fallback={null}>
      <CookieConsent />
    </Suspense>
  );
}
