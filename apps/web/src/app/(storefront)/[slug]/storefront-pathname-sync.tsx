'use client';

import { usePathname } from 'next/navigation';
import { useLayoutEffect, useRef } from 'react';

/**
 * Isolates Next's dynamic-param `usePathname()` read inside its own Suspense
 * boundary so uncached route segments never trap static PPR route children.
 */
export function StorefrontPathnameSync({
  canResetScroll,
  onPathnameChange,
  scrollBasePath,
}: {
  canResetScroll?: (destination: string) => boolean;
  scrollBasePath?: string;
  onPathnameChange: (pathname: string | null) => void;
}) {
  const pathname = usePathname();

  const previousPath = useRef(pathname);
  const historyTarget = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (scrollBasePath === undefined) return;
    const rememberHistory = () => {
      historyTarget.current = window.location.pathname;
    };
    window.addEventListener('popstate', rememberHistory);
    return () => window.removeEventListener('popstate', rememberHistory);
  }, [scrollBasePath]);

  useLayoutEffect(() => {
    // A short route can expose the previous page's footer for one frame
    // before its own client bundle mounts. Reset during the route commit.
    if (pathname && previousPath.current !== pathname) {
      if (
        previousPath.current &&
        scrollBasePath !== undefined &&
        historyTarget.current !== window.location.pathname &&
        !window.location.hash &&
        (pathname === `${scrollBasePath}/cart` ||
          pathname === `${scrollBasePath}/search` ||
          pathname === `${scrollBasePath}/checkout`) &&
        canResetScroll?.(pathname) !== false
      ) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      previousPath.current = pathname;
      historyTarget.current = null;
    }
    onPathnameChange(pathname);
  }, [canResetScroll, onPathnameChange, pathname, scrollBasePath]);

  return null;
}
