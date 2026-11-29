'use client';

import { useContext, useLayoutEffect } from 'react';
import type { StorefrontAppearance } from '@/components/storefront/storefront-appearance';
import { StorefrontShellBridgeContext } from './storefront-shell-bridge-context';

/** Signals an unpublished tenant to StorefrontClientShell so native chrome stays hidden. */
export function StorefrontShellUnpublishedSync({
  appearance,
}: {
  appearance: StorefrontAppearance;
}) {
  const publish = useContext(StorefrontShellBridgeContext);

  useLayoutEffect(() => {
    publish?.({
      kind: 'unpublished',
      appearance,
    });
  }, [appearance, publish]);

  return null;
}
