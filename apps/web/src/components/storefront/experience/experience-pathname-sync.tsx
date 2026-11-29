'use client';

import { usePathname } from 'next/navigation';
import { useLayoutEffect } from 'react';

/**
 * Isolates Next's dynamic-param `usePathname()` read inside its own Suspense
 * boundary so ExperienceShell keeps route children mounted in static shells.
 */
export function ExperiencePathnameSync({
  onPathnameChange,
}: {
  onPathnameChange: (pathname: string | null) => void;
}) {
  const pathname = usePathname();

  useLayoutEffect(() => {
    onPathnameChange(pathname);
  }, [onPathnameChange, pathname]);

  return null;
}
