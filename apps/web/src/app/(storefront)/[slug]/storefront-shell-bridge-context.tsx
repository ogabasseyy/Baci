'use client';

import type { ExperienceManifest } from '@baci/shared/experience';
import { createContext } from 'react';
import type { ChatwootWidgetConfig } from '@/components/storefront/chatwoot-widget';
import type { StorefrontAppearance } from '@/components/storefront/storefront-appearance';
import type { StorefrontShellSnapshot } from '@/hooks/merchant/types';

export type StorefrontBridgeExperienceState =
  | { status: 'none' }
  | { status: 'ready'; routes: ExperienceManifest['routes'] }
  | { status: 'unavailable' };

export type StorefrontShellBridgeState =
  | {
      kind: 'ready';
      appearance: StorefrontAppearance;
      chatwootConfig: ChatwootWidgetConfig | null;
      experienceState: StorefrontBridgeExperienceState;
      shellSnapshot: StorefrontShellSnapshot;
    }
  | {
      kind: 'unpublished';
      appearance: StorefrontAppearance;
    };

export type PublishBridgeState = (
  next: StorefrontShellBridgeState | null
) => void;

export const StorefrontShellBridgeContext =
  createContext<PublishBridgeState | null>(null);
