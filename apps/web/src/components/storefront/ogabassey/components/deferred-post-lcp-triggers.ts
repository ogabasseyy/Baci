import type React from 'react';
import { waitForLcpWindowEnd } from '@/lib/posthog/wait-for-lcp';

export interface DeferredPostLcpTriggerOptions {
  timeoutMs: number;
  deferTimeoutUntilLcp: boolean;
  viewportTargetRef?: React.RefObject<HTMLElement | null>;
  viewportRootMargin: string;
  onActivate: () => void;
}

/**
 * Arms the optional timeout backstop and viewport IntersectionObserver for
 * `useDeferredActivation`, optionally waiting until `waitForLcpWindowEnd()`
 * resolves so below-fold/passive chrome never competes with LCP.
 */
export function armDeferredPostLcpTriggers({
  timeoutMs,
  deferTimeoutUntilLcp,
  viewportTargetRef,
  viewportRootMargin,
  onActivate,
}: DeferredPostLcpTriggerOptions): () => void {
  if (timeoutMs <= 0 && !viewportTargetRef) {
    return () => undefined;
  }

  let cancelled = false;
  let timeoutId: number | undefined;
  let viewportObserver: IntersectionObserver | undefined;

  const arm = () => {
    if (cancelled) {
      return;
    }
    if (timeoutMs > 0 && timeoutId === undefined) {
      timeoutId = window.setTimeout(onActivate, timeoutMs);
    }
    const viewportEl = viewportTargetRef?.current;
    if (
      viewportEl &&
      viewportObserver === undefined &&
      typeof window.IntersectionObserver === 'function'
    ) {
      viewportObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            onActivate();
          }
        },
        { rootMargin: viewportRootMargin }
      );
      viewportObserver.observe(viewportEl);
    }
  };

  if (deferTimeoutUntilLcp) {
    void waitForLcpWindowEnd().then(arm);
  } else {
    arm();
  }

  return () => {
    cancelled = true;
    viewportObserver?.disconnect();
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
  };
}
