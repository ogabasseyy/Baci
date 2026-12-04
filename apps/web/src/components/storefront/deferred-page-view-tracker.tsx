'use client';

import type { ComponentType } from 'react';
import { useEffect, useState } from 'react';
import { schedulePostLcpActivation } from '@/lib/dom/schedule-post-lcp-activation';

interface DeferredPageViewTrackerProps {
  merchantId: string;
  loadTrackerModule?: () => Promise<PageViewTrackerModule>;
}

// Preserve the short-visit reporting window of the original tracker.
const PAGE_VIEW_TRACKER_MAX_WAIT_MS = 600;

interface PageViewTrackerModule {
  PageViewTracker: ComponentType<DeferredPageViewTrackerProps>;
}

/**
 * Module-scope dynamic import so the component body stays free of `import()`
 * expressions, which block React Compiler memoization.
 */
function loadDefaultTrackerModule(): Promise<PageViewTrackerModule> {
  return import('./page-view-tracker');
}

export function DeferredPageViewTracker({
  merchantId,
  loadTrackerModule,
}: DeferredPageViewTrackerProps) {
  const [Tracker, setTracker] = useState<
    PageViewTrackerModule['PageViewTracker'] | null
  >(null);

  useEffect(() => {
    if (Tracker) {
      return;
    }

    let cancelled = false;
    const cancelActivation = schedulePostLcpActivation(
      () => {
        const trackerModule =
          loadTrackerModule?.() ?? loadDefaultTrackerModule();
        void trackerModule
          .then((module) => {
            if (!cancelled) setTracker(() => module.PageViewTracker);
          })
          .catch(() => {
            // A failed analytics import must leave the storefront usable.
          });
      },
      { flushOnScroll: true, maxWaitMs: PAGE_VIEW_TRACKER_MAX_WAIT_MS }
    );

    return () => {
      cancelled = true;
      cancelActivation();
    };
  }, [Tracker, loadTrackerModule]);

  if (!Tracker) {
    return null;
  }

  return <Tracker merchantId={merchantId} />;
}
