'use client';

import { type RefObject, useEffect, useState } from 'react';

/**
 * Tracks whether a DOM element matching `selector` exists inside `scopeSelector`
 * (resolved from `elementRef`) or `document.body` when `scopeSelector` is omitted.
 */
export function useScopedSelectorPresence(
  elementRef: RefObject<HTMLElement | null>,
  selector?: string,
  scopeSelector?: string
): boolean {
  const [isPresent, setIsPresent] = useState(false);

  useEffect(() => {
    if (!selector) {
      setIsPresent(false);
      return;
    }

    const scopeRoot = scopeSelector
      ? (elementRef.current?.closest(scopeSelector) ?? null)
      : document.body;

    if (!scopeRoot) {
      setIsPresent(false);
      return;
    }

    const syncPresence = () => {
      setIsPresent(Boolean(scopeRoot.querySelector(selector)));
    };

    syncPresence();

    if (typeof MutationObserver === 'undefined') {
      return;
    }

    const observer = new MutationObserver(syncPresence);
    observer.observe(scopeRoot, {
      childList: true,
      subtree: true,
    });
    return () => observer.disconnect();
  }, [elementRef, scopeSelector, selector]);

  return isPresent;
}
