'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useLayoutEffect, useRef } from 'react';
import { stripTrackingParams } from '@/lib/strip-tracking-params';
import { trackStorefrontDocumentScroll } from './storefront-document-scroll';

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

  const query = new URLSearchParams(useSearchParams()?.toString());
  const page = query.get('page') || '1';
  query.delete('page');
  stripTrackingParams(query);
  query.sort();
  const filters = query.toString();
  const previous = useRef({ pathname, page, filters });
  const historyTarget = useRef<string | null>(null);

  const manageScroll = Boolean(
    pathname &&
      scrollBasePath !== undefined &&
      (pathname === scrollBasePath ||
        pathname.startsWith(`${scrollBasePath}/`)) &&
      canResetScroll?.(pathname) !== false
  );

  useLayoutEffect(() => {
    if (manageScroll) return trackStorefrontDocumentScroll();
  }, [manageScroll]);

  useLayoutEffect(() => {
    if (scrollBasePath === undefined) return;
    const rememberHistory = () => {
      historyTarget.current = window.location.href;
    };
    // Browsers can commit a traversal before popstate reaches the router.
    const navigation = window.navigation;
    const onEntryChange = (event: NavigationCurrentEntryChangeEvent) => {
      if (event.navigationType === 'traverse') rememberHistory();
    };
    navigation?.addEventListener('currententrychange', onEntryChange);
    window.addEventListener('popstate', rememberHistory, true);
    return () => {
      navigation?.removeEventListener('currententrychange', onEntryChange);
      window.removeEventListener('popstate', rememberHistory, true);
    };
  }, [scrollBasePath]);

  useLayoutEffect(() => {
    // A streamed page can inherit the previous scroll position before it has a
    // visible target. Reset new storefront paths at commit, leaving history,
    // hashes and other query changes to the router.
    if (pathname) {
      const last = previous.current;
      // Changing a filter can also remove the page number.
      const paginating = last.page !== page && last.filters === filters;
      if (
        last.pathname &&
        (last.pathname !== pathname || paginating) &&
        manageScroll &&
        historyTarget.current !== window.location.href &&
        !window.location.hash
      ) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      previous.current = { pathname, page, filters };
      historyTarget.current = null;
    }
    onPathnameChange(pathname);
  }, [filters, manageScroll, onPathnameChange, page, pathname]);

  return null;
}
