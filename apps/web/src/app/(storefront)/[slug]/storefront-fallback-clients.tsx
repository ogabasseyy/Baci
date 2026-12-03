'use client';

import { lazy, type ReactNode, Suspense } from 'react';
import type { StorefrontWrapperProps } from './storefront-wrapper';

const MissingPage = lazy(() =>
  import('./storefront-not-found-content').then(
    ({ StorefrontNotFoundContent }) => ({
      default: StorefrontNotFoundContent,
    })
  )
);
const DefaultStore = lazy(() =>
  import('./storefront-wrapper').then(({ StorefrontWrapper }) => ({
    default: StorefrontWrapper,
  }))
);

export function StorefrontNotFoundClient() {
  return (
    <Suspense fallback={null}>
      <MissingPage />
    </Suspense>
  );
}

export function DefaultStorefrontClient({
  fallback,
  ...props
}: StorefrontWrapperProps & { fallback: ReactNode }) {
  return (
    <Suspense fallback={fallback}>
      <DefaultStore {...props} />
    </Suspense>
  );
}
