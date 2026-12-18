'use client';

import type { ReactNode } from 'react';
import { ExperienceShellContext } from '@/components/storefront/experience/experience-shell-context';
import { useLazyExperienceShell } from './use-lazy-experience-shell';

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
  const { controller, loadFailed, LoadedRuntime } =
    useLazyExperienceShell(merchantSlug);

  return (
    <ExperienceShellContext.Provider value={loadFailed ? null : controller}>
      {LoadedRuntime ? (
        <LoadedRuntime controller={controller} merchantSlug={merchantSlug} />
      ) : null}
      {children}
    </ExperienceShellContext.Provider>
  );
}
