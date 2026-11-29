'use client';

import { useContext, useLayoutEffect } from 'react';
import type { ChatwootWidgetConfig } from '@/components/storefront/chatwoot-widget';
import type { StorefrontAppearance } from '@/components/storefront/storefront-appearance';
import type { StorefrontShellSnapshot } from '@/hooks/merchant/types';
import {
  type StorefrontBridgeExperienceState,
  StorefrontShellBridgeContext,
} from './storefront-shell-bridge-context';

/** Publishes resolved tenant snapshot, appearance, and experience state into StorefrontClientShell. */
export function StorefrontShellBridgeSync({
  appearance,
  chatwootConfig,
  experienceState = { status: 'none' },
  shellSnapshot,
}: {
  appearance: StorefrontAppearance;
  chatwootConfig: ChatwootWidgetConfig | null;
  experienceState?: StorefrontBridgeExperienceState;
  shellSnapshot: StorefrontShellSnapshot;
}) {
  const publish = useContext(StorefrontShellBridgeContext);

  useLayoutEffect(() => {
    publish?.({
      kind: 'ready',
      appearance,
      chatwootConfig,
      experienceState,
      shellSnapshot,
    });
  }, [appearance, chatwootConfig, experienceState, publish, shellSnapshot]);

  return null;
}
