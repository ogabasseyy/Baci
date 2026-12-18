'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

type ReviewsSectionComponent =
  (typeof import('@/components/storefront/reviews-section'))['ReviewsSection'];

export type ReviewsSectionLoader = () => Promise<{
  ReviewsSection: ReviewsSectionComponent;
}>;

function defaultLoadReviewsSection(): Promise<{
  ReviewsSection: ReviewsSectionComponent;
}> {
  return import('@/components/storefront/reviews-section');
}

export interface DeferredReviewsTabPanelProps {
  productId: string;
  productName: string;
  loadReviewsSection?: ReviewsSectionLoader;
}

export function DeferredReviewsTabPanel({
  productId,
  productName,
  loadReviewsSection = defaultLoadReviewsSection,
}: DeferredReviewsTabPanelProps) {
  const [LoadedReviewsSection, setLoadedReviewsSection] =
    useState<ReviewsSectionComponent | null>(null);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setHasLoadError(false);
    void loadReviewsSection()
      .then((mod) => {
        if (!cancelled) {
          setLoadedReviewsSection(() => mod.ReviewsSection);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHasLoadError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [loadReviewsSection, retryCount]);

  if (LoadedReviewsSection) {
    return (
      <LoadedReviewsSection
        productId={productId}
        productName={productName}
        className="py-0"
      />
    );
  }

  if (hasLoadError) {
    return (
      <div
        id="reviews"
        role="alert"
        className="rounded-lg bg-muted/30 px-4 py-8 text-center"
      >
        <p className="mb-4 text-sm text-muted-foreground">
          Customer reviews could not be loaded. Check your connection and try
          again.
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => setRetryCount((count) => count + 1)}
        >
          Try Again
        </Button>
      </div>
    );
  }

  return (
    <div
      id="reviews"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Loading customer reviews..."
      className="animate-pulse space-y-4 py-6"
    >
      <div className="h-8 w-1/3 rounded bg-muted" />
      <div className="h-24 w-full rounded bg-muted" />
    </div>
  );
}
