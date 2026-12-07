'use client';

import { type ComponentType, useEffect, useState } from 'react';
import { logger } from '@/lib/logger';
import type { SocialPixelScriptProps } from './social-pixel-scripts';

export type SocialPixelScriptComponent = ComponentType<SocialPixelScriptProps>;

let cachedScript: SocialPixelScriptComponent | null = null;
let scriptLoaderPromise: Promise<SocialPixelScriptComponent | null> | null =
  null;

export function getCachedSocialPixelScript(): SocialPixelScriptComponent | null {
  return cachedScript;
}

export function resetSocialPixelScriptLoaderForTest(): void {
  cachedScript = null;
  scriptLoaderPromise = null;
}

/**
 * Deduplicates dynamic loading of `SocialPixelScript` and clears failed
 * promises so connectivity recovery or navigation remounts can retry.
 */
export function loadSocialPixelScript(): Promise<SocialPixelScriptComponent | null> {
  if (cachedScript) {
    return Promise.resolve(cachedScript);
  }

  scriptLoaderPromise ??= import('./social-pixel-scripts')
    .then((mod) => {
      cachedScript = mod.default;
      return cachedScript;
    })
    .catch((error: unknown) => {
      scriptLoaderPromise = null;
      logger.warn({
        message: 'Failed to load social pixel scripts',
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    });

  return scriptLoaderPromise;
}

export function DeferredSocialPixelScript(props: SocialPixelScriptProps) {
  const [Script, setScript] = useState<SocialPixelScriptComponent | null>(() =>
    getCachedSocialPixelScript()
  );
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (Script || loadFailed) return;
    let active = true;

    const cached = getCachedSocialPixelScript();
    if (cached) {
      setScript(() => cached);
      return;
    }

    void loadSocialPixelScript().then((loaded) => {
      if (!active) return;
      if (loaded) {
        setScript(() => loaded);
      } else {
        setLoadFailed(true);
      }
    });

    return () => {
      active = false;
    };
  }, [Script, loadFailed]);

  useEffect(() => {
    if (!loadFailed || Script) return;
    const handleOnline = () => {
      setLoadFailed(false);
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [Script, loadFailed]);

  return Script ? <Script {...props} /> : null;
}
