'use client';

import { lazy, Suspense } from 'react';

const MissingPage = lazy(() =>
  import('./storefront-not-found-content').then(
    ({ StorefrontNotFoundContent }) => ({
      default: StorefrontNotFoundContent,
    })
  )
);

export function StorefrontNotFoundClient() {
  return (
    <Suspense fallback={null}>
      <MissingPage />
    </Suspense>
  );
}
