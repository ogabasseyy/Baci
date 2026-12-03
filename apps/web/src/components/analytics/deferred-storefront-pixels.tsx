'use client';

import { type ComponentType, useEffect, useState } from 'react';
import { waitForLcpWindowEnd } from '@/lib/posthog/wait-for-lcp';
import type { StorefrontPixelsProps } from './storefront-pixels';

function loadStorefrontPixels() {
  return import('./storefront-pixels');
}

export function DeferredStorefrontPixels({
  deferUntilLcp,
  settings,
}: StorefrontPixelsProps & { deferUntilLcp: boolean }) {
  const [Pixels, setPixels] =
    useState<ComponentType<StorefrontPixelsProps> | null>(null);
  const configured = Boolean(
    settings?.chatgpt_pixel_id ||
      settings?.facebook_pixel_id ||
      settings?.twitter_pixel_id ||
      settings?.tiktok_pixel_id ||
      settings?.snapchat_pixel_id
  );

  useEffect(() => {
    if (!configured || Pixels) return;

    let cancelled = false;
    const ready = deferUntilLcp ? waitForLcpWindowEnd() : Promise.resolve();
    void ready
      .then(() => (cancelled ? null : loadStorefrontPixels()))
      .then((module) => {
        if (!cancelled && module) setPixels(() => module.StorefrontPixels);
      })
      .catch((error: unknown) => {
        if (!cancelled)
          console.warn('Storefront pixels could not initialize', error);
      });

    return () => {
      cancelled = true;
    };
  }, [configured, deferUntilLcp, Pixels]);

  return configured && Pixels ? <Pixels settings={settings} /> : null;
}
