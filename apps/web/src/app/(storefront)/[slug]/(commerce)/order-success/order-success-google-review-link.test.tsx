import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BACI_GOOGLE_REVIEW_URL } from '@/lib/post-purchase-actions';
import { OrderSuccessGoogleReviewLink } from './order-success-google-review-link';

describe('OrderSuccessGoogleReviewLink', () => {
  it('renders the review link when shown', () => {
    render(<OrderSuccessGoogleReviewLink show />);

    expect(
      screen.getByRole('link', { name: /leave a google review/i })
    ).toHaveAttribute('href', BACI_GOOGLE_REVIEW_URL);
  });

  it('renders nothing when hidden', () => {
    const { container } = render(<OrderSuccessGoogleReviewLink show={false} />);

    expect(container.firstChild).toBeNull();
  });
});
