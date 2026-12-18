'use client';

import { type ComponentType, useEffect, useState } from 'react';
import { logger } from '@/lib/logger';
import type { ChatwootWidgetConfig } from './chatwoot-widget-config';
import { CHATWOOT_OPEN_EVENT } from './request-chatwoot-open';

export type ChatwootActiveAddonsModule = ComponentType<{
  config: ChatwootWidgetConfig;
}>;

export type ChatwootActiveAddonsImporter = () => Promise<{
  default: ChatwootActiveAddonsModule;
}>;

let cachedAddons: ChatwootActiveAddonsModule | null = null;
let addonsLoaderPromise: Promise<ChatwootActiveAddonsModule | null> | null =
  null;

function defaultImportChatwootActiveAddons() {
  return import('./chatwoot-active-addons');
}

export function getCachedChatwootActiveAddons(): ChatwootActiveAddonsModule | null {
  return cachedAddons;
}

export function resetChatwootActiveAddonsLoaderForTest(): void {
  cachedAddons = null;
  addonsLoaderPromise = null;
}

/**
 * Deduplicates dynamic loading of `ChatwootActiveAddons` and clears any
 * failed in-flight promise so subsequent reconnect or open attempts can retry.
 */
export function loadChatwootActiveAddons(
  importer: ChatwootActiveAddonsImporter = defaultImportChatwootActiveAddons
): Promise<ChatwootActiveAddonsModule | null> {
  if (cachedAddons) {
    return Promise.resolve(cachedAddons);
  }

  addonsLoaderPromise ??= importer()
    .then((mod) => {
      cachedAddons = mod.default;
      return cachedAddons;
    })
    .catch((error: unknown) => {
      addonsLoaderPromise = null;
      logger.warn({
        message: 'Failed to load Chatwoot add-ons',
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    });

  return addonsLoaderPromise;
}

/**
 * Loads `ChatwootActiveAddons` only once `enabled` is true, contains transient
 * chunk errors safely, and retries on `online`, open requests, or widget open.
 */
export function useChatwootActiveAddons(
  enabled: boolean
): ChatwootActiveAddonsModule | null {
  const [Addons, setAddons] = useState<ChatwootActiveAddonsModule | null>(() =>
    enabled ? getCachedChatwootActiveAddons() : null
  );
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!enabled || Addons || loadFailed) return;
    let active = true;

    const cached = getCachedChatwootActiveAddons();
    if (cached) {
      setAddons(() => cached);
      return;
    }

    void loadChatwootActiveAddons().then((loaded) => {
      if (!active) return;
      if (loaded) {
        setAddons(() => loaded);
      } else {
        setLoadFailed(true);
      }
    });

    return () => {
      active = false;
    };
  }, [Addons, enabled, loadFailed]);

  useEffect(() => {
    if (!enabled || !loadFailed || Addons) return;
    const retryLoad = () => {
      setLoadFailed(false);
    };
    window.addEventListener('online', retryLoad);
    window.addEventListener(CHATWOOT_OPEN_EVENT, retryLoad);
    window.addEventListener('chatwoot:opened', retryLoad);
    return () => {
      window.removeEventListener('online', retryLoad);
      window.removeEventListener(CHATWOOT_OPEN_EVENT, retryLoad);
      window.removeEventListener('chatwoot:opened', retryLoad);
    };
  }, [Addons, enabled, loadFailed]);

  return enabled ? Addons : null;
}
