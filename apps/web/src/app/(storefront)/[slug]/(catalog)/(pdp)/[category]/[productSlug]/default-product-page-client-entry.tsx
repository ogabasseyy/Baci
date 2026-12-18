'use client';

import { lazy, Suspense } from 'react';
import type { DefaultProductPageClientShellProps } from './default-product-page-client-shell';

const ClientShell = lazy(() =>
  import('./default-product-page-client-shell').then((mod) => ({
    default: mod.DefaultProductPageClientShell,
  }))
);

/** Lazy client entry so Ogabassey PDPs avoid downloading generic PDP chunks. */
export function DefaultProductPageClientEntry(
  props: DefaultProductPageClientShellProps
) {
  return (
    <Suspense fallback={props.semanticSections}>
      <ClientShell {...props} />
    </Suspense>
  );
}
