'use client';

import { type ComponentType, type ReactNode, useEffect, useState } from 'react';
import { ExperienceShellContext } from '@/components/storefront/experience/experience-shell-context';
import {
  createExperienceShellController,
  type ExperienceShellController,
} from '@/components/storefront/experience/experience-shell-controller';
import { logger } from '@/lib/logger';

interface ExperienceShellRuntimeProps {
  controller: ExperienceShellController;
  merchantSlug: string;
}

type ExperienceShellRuntimeComponent =
  ComponentType<ExperienceShellRuntimeProps>;

let cachedExperienceRuntime: ExperienceShellRuntimeComponent | null = null;

/**
 * Provides `ExperienceShellContext` immediately around a stable `{children}`
 * position so route subtrees never suspend, unmount, or remount while the
 * Experience runtime chunk downloads on demand as a sibling.
 */
export function LazyExperienceShell({
  children,
  merchantSlug,
}: {
  children: ReactNode;
  merchantSlug: string;
}) {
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

  return (
    <ExperienceShellContext.Provider value={loadFailed ? null : controller}>
      {LoadedRuntime ? (
        <LoadedRuntime controller={controller} merchantSlug={merchantSlug} />
      ) : null}
      {children}
    </ExperienceShellContext.Provider>
  );
}
