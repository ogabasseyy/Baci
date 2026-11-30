'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useLayoutEffect } from 'react';

/**
 * Isolates Next's dynamic-param `usePathname()` and `useSearchParams()` reads
 * inside its own Suspense boundary so ExperienceShell keeps route children
 * mounted in static shells while observing query-only navigations.
 */
export function ExperiencePathnameSync({
  onPathnameChange,
  onLocationChange,
}: {
  onPathnameChange: (pathname: string | null) => void;
  onLocationChange?: (search?: string) => void;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchKey = searchParams?.toString() ?? '';

  useLayoutEffect(() => {
    onPathnameChange(pathname);
    onLocationChange?.(searchKey);
  }, [onPathnameChange, onLocationChange, pathname, searchKey]);

  return null;
}
