'use client';

import { type ComponentType, type ReactNode, useEffect, useState } from 'react';

type ExperienceShellProps = {
  children: ReactNode;
  merchantSlug: string;
};

type ExperienceShellComponent = ComponentType<ExperienceShellProps>;

let cachedExperienceShell: ExperienceShellComponent | null = null;

/**
 * Loads `ExperienceShell` on demand without wrapping storefront children in a
 * Suspense boundary. Children render immediately while the Experience runtime
 * chunk downloads, and the chunk is never imported when Experience is disabled.
 */
export function LazyExperienceShell({
  children,
  merchantSlug,
}: ExperienceShellProps) {
  const [LoadedShell, setLoadedShell] =
    useState<ExperienceShellComponent | null>(() => cachedExperienceShell);

  useEffect(() => {
    if (LoadedShell) return;
    let active = true;

    void import('@/components/storefront/experience/ExperienceShell')
      .then((mod) => {
        cachedExperienceShell = mod.ExperienceShell;
        if (active) {
          setLoadedShell(() => mod.ExperienceShell);
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [LoadedShell]);

  if (!LoadedShell) {
    return <>{children}</>;
  }

  return <LoadedShell merchantSlug={merchantSlug}>{children}</LoadedShell>;
}
