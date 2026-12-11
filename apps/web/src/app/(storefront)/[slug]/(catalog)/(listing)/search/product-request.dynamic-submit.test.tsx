import {
  ProductRequestSubmitError,
  submitProductRequest,
} from '@baci/shared/lib/product-request-client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ProductRequest } from './product-request';

vi.mock('@baci/shared/lib/product-request-client', async (original) => ({
  ...(await original<
    typeof import('@baci/shared/lib/product-request-client')
  >()),
  submitProductRequest: vi.fn(),
}));
vi.mock('@/lib/csrf', () => ({ getClientCsrfToken: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ initializeCsrfToken: vi.fn() }));

import { initializeCsrfToken } from '@/lib/api-client';
import { getClientCsrfToken } from '@/lib/csrf';

beforeEach(() => {
  vi.mocked(submitProductRequest).mockReset();
  vi.mocked(getClientCsrfToken)
    .mockReset()
    .mockReturnValue('csrf-cookie-token');
  vi.mocked(initializeCsrfToken).mockReset().mockResolvedValue(null);
});

it('shows a rate-limit message on 429 from the dynamically loaded submit error class', async () => {
  vi.mocked(submitProductRequest).mockRejectedValue(
    new ProductRequestSubmitError(429, 'rate limited')
  );
  render(<ProductRequest query="iPhone 20" merchantSlug="ogabassey" />);
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  fireEvent.change(screen.getByLabelText('Email or phone number'), {
    target: { value: 'shopper@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain(
      'Too many requests. Please try again later.'
    )
  );
  expect(screen.queryByRole('status')).toBeNull();
});

it('shows a connection retry message instead of validation copy if loading the submit module fails', async () => {
  vi.resetModules();
  vi.doMock('@baci/shared/lib/product-request-client', () => {
    throw new Error('chunk load failed');
  });
  try {
    const { ProductRequest: FreshProductRequest } = await import(
      './product-request'
    );
    render(<FreshProductRequest query="iPhone 20" merchantSlug="ogabassey" />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Request this product' })
    );
    fireEvent.change(screen.getByLabelText('Email or phone number'), {
      target: { value: 'shopper@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));

    await waitFor(() => {
      const alertText = screen.getByRole('alert').textContent ?? '';
      expect(alertText).toContain('Check your connection and try again.');
      expect(alertText).not.toContain('Check the product name');
    });
    expect(screen.queryByRole('status')).toBeNull();
  } finally {
    vi.doUnmock('@baci/shared/lib/product-request-client');
    vi.resetModules();
  }
});
