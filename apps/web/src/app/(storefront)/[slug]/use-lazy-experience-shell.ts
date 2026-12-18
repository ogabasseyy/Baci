'use client';

import { type ComponentType, useEffect, useState } from 'react';
import {
  createExperienceShellController,
  type ExperienceShellController,
} from '@/components/storefront/experience/experience-shell-controller';
import { logger } from '@/lib/logger';

export interface ExperienceShellRuntimeProps {
  controller: ExperienceShellController;
  merchantSlug: string;
}

export type ExperienceShellRuntimeComponent =
  ComponentType<ExperienceShellRuntimeProps>;

let cachedExperienceRuntime: ExperienceShellRuntimeComponent | null = null;

/**
 * Owns lazy loading, cancellation, failure containment, controller recovery,
 * and `online` retry for `ExperienceShellRuntime`.
 */
export function useLazyExperienceShell(merchantSlug: string): {
  controller: ExperienceShellController;
  loadFailed: boolean;
  LoadedRuntime: ExperienceShellRuntimeComponent | null;
} {
  const [controller] = useState(createExperienceShellController);
  const [LoadedRuntime, setLoadedRuntime] =
    useState<ExperienceShellRuntimeComponent | null>(
      () => cachedExperienceRuntime
    );
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (LoadedRuntime) return;
    let active = true;

    void import('@/components/storefront/experience/ExperienceShellRuntime')
      .then((mod) => {
        const Runtime = mod.ExperienceShellRuntime;
        cachedExperienceRuntime = Runtime;
        if (active) {
          // Clear any prior failed-instance state before restoring context so
          // ExperienceRouteBoundary can reactivate the same launch instance.
          if (controller.getSnapshot()?.active === false) {
            controller.exit();
          }
          setLoadFailed(false);
          setLoadedRuntime(() => Runtime);
        }
      })
      .catch((error: unknown) => {
        logger.warn({
          message: 'Failed to load ExperienceShellRuntime chunk',
          merchantSlug,
          attempt: retryCount + 1,
          error: error instanceof Error ? error.message : String(error),
        });
        if (active) {
          controller.failFrame();
          setLoadFailed(true);
        }
      });

    return () => {
      active = false;
    };
  }, [LoadedRuntime, controller, merchantSlug, retryCount]);

  useEffect(() => {
    if (!loadFailed || LoadedRuntime) return;
    const handleOnline = () => {
      setRetryCount((count) => count + 1);
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [LoadedRuntime, loadFailed]);

  return { controller, loadFailed, LoadedRuntime };
}
