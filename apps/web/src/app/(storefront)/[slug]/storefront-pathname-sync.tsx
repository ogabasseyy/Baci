'use client';

import { usePathname } from 'next/navigation';
import { useLayoutEffect } from 'react';

/**
 * Isolates Next's dynamic-param `usePathname()` read inside its own Suspense
 * boundary so uncached route segments never trap static PPR route children.
 */
export function StorefrontPathnameSync({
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
