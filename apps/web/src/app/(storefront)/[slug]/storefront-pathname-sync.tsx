'use client';

import { usePathname } from 'next/navigation';
import { useLayoutEffect } from 'react';

export const STOREFRONT_PATHNAME_CHANGE_EVENT = 'baci:pathname-change';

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
    window.dispatchEvent(
      new CustomEvent<string | null>(STOREFRONT_PATHNAME_CHANGE_EVENT, {
        detail: pathname,
      })
    );
  }, [onPathnameChange, pathname]);

  return null;
}
