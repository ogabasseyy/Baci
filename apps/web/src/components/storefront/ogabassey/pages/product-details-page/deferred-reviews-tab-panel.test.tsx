import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReviewsSectionProps } from '@/components/storefront/reviews-section';
import {
  DeferredReviewsTabPanel,
  type ReviewsSectionLoader,
} from './deferred-reviews-tab-panel';

function StubReviewsSection({ productId, productName }: ReviewsSectionProps) {
  return (
    <section id="reviews" data-testid="loaded-reviews-section">
      Reviews for {productName} ({productId})
    </section>
  );
}

describe('DeferredReviewsTabPanel', () => {
  it('renders loading skeleton until the reviews chunk resolves', async () => {
    let resolveChunk:
      | ((value: { ReviewsSection: typeof StubReviewsSection }) => void)
      | undefined;
    const loader: ReviewsSectionLoader = () =>
      new Promise((resolve) => {
        resolveChunk = resolve;
      });

    render(
      <DeferredReviewsTabPanel
        productId="prod-1"
        productName="iPhone 13"
        loadReviewsSection={loader}
      />
    );

    expect(
      screen.getByRole('status', { name: 'Loading customer reviews...' })
    ).toBeInTheDocument();

    resolveChunk?.({ ReviewsSection: StubReviewsSection });

    expect(
      await screen.findByTestId('loaded-reviews-section')
    ).toHaveTextContent('Reviews for iPhone 13 (prod-1)');
  });

  it('renders a recoverable alert state when chunk loading fails and retries on click', async () => {
    const loader = vi
      .fn<ReviewsSectionLoader>()
      .mockRejectedValueOnce(new Error('ChunkLoadError'))
      .mockResolvedValueOnce({ ReviewsSection: StubReviewsSection });

    render(
      <DeferredReviewsTabPanel
        productId="prod-2"
        productName="Tecno Spark 50"
        loadReviewsSection={loader}
      />
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Customer reviews could not be loaded.');
    expect(document.getElementById('reviews')).toBe(alert);

    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));

    expect(
      await screen.findByTestId('loaded-reviews-section')
    ).toHaveTextContent('Reviews for Tecno Spark 50 (prod-2)');
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
