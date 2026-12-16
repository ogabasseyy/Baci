import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewForm } from './review-form';

const toastMock = vi.fn();

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: toastMock }),
}));

describe('ReviewForm', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    toastMock.mockClear();
    window.localStorage.clear();
  });

  it('keeps a live region mounted and marks the action busy while submitting', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(new Promise(() => undefined))
    );

    render(<ReviewForm productId="product-1" productName="Test Product" />);

    const submitButton = screen.getByRole('button', {
      name: 'Submit Review',
    });
    expect(submitButton).toHaveAttribute('aria-busy', 'false');
    expect(screen.getByRole('status')).toHaveTextContent('');

    fireEvent.click(screen.getByRole('button', { name: 'Rate 5 out of 5' }));
    fireEvent.change(screen.getByLabelText('Email *'), {
      target: { value: 'customer@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Review' }));

    await waitFor(() => {
      expect(submitButton).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByRole('status')).toHaveTextContent(
        'Submitting review.'
      );
    });
  });

  it('submits camelCase review payload with optional orderId and shows thank-you state', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ success: true }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const onSuccess = vi.fn();

    const reviewToken = 'b'.repeat(64);
    render(
      <ReviewForm
        productId="11111111-1111-4111-8111-111111111111"
        productName="iPhone 13"
        orderId="22222222-2222-4222-8222-222222222222"
        reviewToken={reviewToken}
        onSuccess={onSuccess}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Rate 5 out of 5' }));
    fireEvent.change(screen.getByLabelText('Email *'), {
      target: { value: 'buyer@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Name (optional)'), {
      target: { value: 'Jane Buyer' },
    });
    fireEvent.change(screen.getByLabelText('Review Title (optional)'), {
      target: { value: 'Authentic device' },
    });
    fireEvent.change(screen.getByLabelText('Your Review (optional)'), {
      target: { value: 'Fast delivery and sealed box.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Review' }));

    await waitFor(() => {
      expect(screen.getByText('Thank You!')).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        productId: '11111111-1111-4111-8111-111111111111',
        orderId: '22222222-2222-4222-8222-222222222222',
        reviewToken,
        customerEmail: 'buyer@example.com',
        customerName: 'Jane Buyer',
        rating: 5,
        title: 'Authentic device',
        body: 'Fast delivery and sealed box.',
      }),
    });
    expect(window.localStorage.getItem('customerEmail')).toBe(
      'buyer@example.com'
    );
    expect(onSuccess).toHaveBeenCalledOnce();
  });
});
