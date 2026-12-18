import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewRatingDialog } from './review-rating-dialog';

vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: ({ alt, src }: { alt: string; src: string }) => (
    <img alt={alt} src={src} />
  ),
}));

const sampleProduct = {
  id: 'prod-1',
  image: 'https://cdn.ogabassey.com/iphone.webp',
  name: 'iPhone 15 Pro',
};

describe('ReviewRatingDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('requires a star rating before enabling submission and updates feedback text', () => {
    render(
      <ReviewRatingDialog
        onClose={vi.fn()}
        onRestoreFocus={vi.fn()}
        onSubmit={vi.fn()}
        product={sampleProduct}
      />
    );

    expect(
      screen.getByRole('heading', { name: 'iPhone 15 Pro' })
    ).toBeInTheDocument();
    const submitBtn = screen.getByRole('button', { name: 'Submit Review' });
    expect(submitBtn).toBeDisabled();

    const fourStar = screen.getByRole('button', {
      name: 'Rate 4 out of 5 stars',
    });
    fireEvent.mouseEnter(fourStar);
    expect(screen.getByText('Very Good 😄')).toBeInTheDocument();
    fireEvent.mouseLeave(fourStar);

    const fiveStar = screen.getByRole('button', {
      name: 'Rate 5 out of 5 stars',
    });
    fireEvent.click(fiveStar);
    expect(fiveStar).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Excellent! 🤩')).toBeInTheDocument();
    expect(submitBtn).toBeEnabled();
  });

  it('shows submitting state and closes when onSubmit resolves true', async () => {
    let resolveSubmit: (value: boolean) => void = () => {};
    const onSubmit = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveSubmit = resolve;
        })
    );
    const onClose = vi.fn();

    render(
      <ReviewRatingDialog
        onClose={onClose}
        onRestoreFocus={vi.fn()}
        onSubmit={onSubmit}
        product={sampleProduct}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Rate 3 out of 5 stars' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit Review' }));

    expect(
      screen.getByRole('button', { name: /Submitting review/ })
    ).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    resolveSubmit(true);
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(3);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('shows an error alert and stays open when onSubmit resolves false', async () => {
    const onSubmit = vi.fn().mockResolvedValue(false);
    const onClose = vi.fn();

    render(
      <ReviewRatingDialog
        onClose={onClose}
        onRestoreFocus={vi.fn()}
        onSubmit={onSubmit}
        product={sampleProduct}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Rate 2 out of 5 stars' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit Review' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'You can review each product once. Try again if you haven’t already reviewed it.'
      );
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Submit Review' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
