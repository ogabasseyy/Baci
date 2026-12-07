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
it('sends the searched product only when the customer submits contact details', async () => {
  vi.mocked(submitProductRequest).mockResolvedValue();
  render(<ProductRequest query="iPhone 20" merchantSlug="ogabassey" />);
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  expect(screen.getByLabelText('Requested product')).toHaveProperty(
    'value',
    'iPhone 20'
  );
  expect(submitProductRequest).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Email or phone number'), {
    target: { value: 'shopper@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toContain('Request sent')
  );
  expect(submitProductRequest).toHaveBeenCalledWith(
    '/api/storefront/product-requests',
    expect.objectContaining({
      query: 'iPhone 20',
      contact: 'shopper@example.com',
      merchantSlug: 'ogabassey',
    }),
    { csrfToken: 'csrf-cookie-token' }
  );
  expect(initializeCsrfToken).not.toHaveBeenCalled();
});
it('keeps failure visible without showing a sent confirmation', async () => {
  vi.mocked(submitProductRequest).mockRejectedValue(new Error('offline'));
  render(<ProductRequest query="iPhone 20" merchantSlug="ogabassey" />);
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  fireEvent.change(screen.getByLabelText('Email or phone number'), {
    target: { value: 'shopper@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain('Couldn’t send')
  );
  expect(screen.queryByRole('status')).toBeNull();
});
it('recovers when id generation throws instead of wedging pending', async () => {
  vi.mocked(submitProductRequest).mockResolvedValue();
  const randomUUID = vi
    .spyOn(crypto, 'randomUUID')
    .mockImplementationOnce(() => {
      throw new TypeError('crypto unavailable');
    });
  try {
    render(<ProductRequest query="iPhone 20" merchantSlug="ogabassey" />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Request this product' })
    );
    fireEvent.change(screen.getByLabelText('Email or phone number'), {
      target: { value: 'shopper@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Couldn’t send')
    );
    // Pending cleared and the send lock released: the form stays usable.
    expect(screen.getByLabelText('Requested product')).not.toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Send request' })
    ).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Request sent')
    );
  } finally {
    randomUUID.mockRestore();
  }
});
it('falls back to getRandomValues ids in non-secure contexts', async () => {
  vi.mocked(submitProductRequest).mockResolvedValue();
  const descriptor = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
  Object.defineProperty(crypto, 'randomUUID', {
    value: undefined,
    configurable: true,
  });
  try {
    render(<ProductRequest query="iPhone 20" merchantSlug="ogabassey" />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Request this product' })
    );
    fireEvent.change(screen.getByLabelText('Email or phone number'), {
      target: { value: 'shopper@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Request sent')
    );
    expect(submitProductRequest).toHaveBeenCalledWith(
      '/api/storefront/product-requests',
      expect.objectContaining({
        requestId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        ),
      }),
      { csrfToken: 'csrf-cookie-token' }
    );
  } finally {
    if (descriptor) Object.defineProperty(crypto, 'randomUUID', descriptor);
  }
});
it('shows a retry signal instead of a validation error on idempotency conflict', async () => {
  vi.mocked(submitProductRequest).mockRejectedValue(
    new ProductRequestSubmitError(409, 'conflict')
  );
  render(<ProductRequest query="iPhone 20" merchantSlug="ogabassey" />);
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  fireEvent.change(screen.getByLabelText('Email or phone number'), {
    target: { value: 'shopper@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain(
      'conflicts with an earlier one'
    )
  );
  expect(screen.queryByRole('status')).toBeNull();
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

it('mints a fresh id for the same query and contact on another store', async () => {
  vi.mocked(submitProductRequest).mockResolvedValue();
  const { rerender } = render(
    <ProductRequest query="iPhone 20" merchantSlug="ogabassey" />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  fireEvent.change(screen.getByLabelText('Email or phone number'), {
    target: { value: 'shopper@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toContain('Request sent')
  );
  const firstId = vi.mocked(submitProductRequest).mock.calls[0]?.[1] as {
    requestId: string;
  };

  // A new search resets the sent state; restore the identical draft on
  // the other store so only the merchant differs.
  rerender(<ProductRequest query="Galaxy S30" merchantSlug="other-store" />);
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  fireEvent.change(screen.getByLabelText('Requested product'), {
    target: { value: 'iPhone 20' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() => expect(submitProductRequest).toHaveBeenCalledTimes(2));
  const secondId = vi.mocked(submitProductRequest).mock.calls[1]?.[1] as {
    requestId: string;
  };

  // Without the slug in the key, the second store would reuse the id
  // and 409 terminally against the first store's row.
  expect(secondId.requestId).not.toBe(firstId.requestId);
});

it('rotates the id when the same query is requested again after success', async () => {
  vi.mocked(submitProductRequest).mockResolvedValue();
  const { rerender } = render(
    <ProductRequest query="iPhone 20" merchantSlug="ogabassey" />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  fireEvent.change(screen.getByLabelText('Email or phone number'), {
    target: { value: 'shopper@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toContain('Request sent')
  );
  const firstId = vi.mocked(submitProductRequest).mock.calls[0]?.[1] as {
    requestId: string;
  };

  // Navigate away and back to the identical query while mounted.
  rerender(<ProductRequest query="Galaxy S30" merchantSlug="ogabassey" />);
  rerender(<ProductRequest query="iPhone 20" merchantSlug="ogabassey" />);
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  fireEvent.change(screen.getByLabelText('Email or phone number'), {
    target: { value: 'shopper@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() => expect(submitProductRequest).toHaveBeenCalledTimes(2));
  const secondId = vi.mocked(submitProductRequest).mock.calls[1]?.[1] as {
    requestId: string;
  };

  // Without rotation the intake RPC replays success on the stale id
  // without creating a new merchant row, even after its 24h window.
  expect(secondId.requestId).not.toBe(firstId.requestId);
});

it('reuses the id for an uncertain retry after a failure', async () => {
  vi.mocked(submitProductRequest)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce();
  render(<ProductRequest query="iPhone 20" merchantSlug="ogabassey" />);
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  fireEvent.change(screen.getByLabelText('Email or phone number'), {
    target: { value: 'shopper@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() => expect(screen.getByRole('alert')).toBeDefined());
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() => expect(submitProductRequest).toHaveBeenCalledTimes(2));

  // The first attempt may have committed server-side: the retry must
  // carry the same id so the RPC dedupes instead of double-creating.
  const firstId = vi.mocked(submitProductRequest).mock.calls[0]?.[1] as {
    requestId: string;
  };
  const secondId = vi.mocked(submitProductRequest).mock.calls[1]?.[1] as {
    requestId: string;
  };
  expect(secondId.requestId).toBe(firstId.requestId);
});

it('fails closed without a CSPRNG instead of minting a weak id', async () => {
  vi.mocked(submitProductRequest).mockResolvedValue();
  const uuidDescriptor = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
  const valuesDescriptor = Object.getOwnPropertyDescriptor(
    crypto,
    'getRandomValues'
  );
  Object.defineProperty(crypto, 'randomUUID', {
    value: undefined,
    configurable: true,
  });
  Object.defineProperty(crypto, 'getRandomValues', {
    value: undefined,
    configurable: true,
  });
  try {
    render(<ProductRequest query="iPhone 20" merchantSlug="ogabassey" />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Request this product' })
    );
    fireEvent.change(screen.getByLabelText('Email or phone number'), {
      target: { value: 'shopper@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Couldn’t send')
    );
    expect(submitProductRequest).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  } finally {
    // Both methods may live on the prototype (no own descriptor): then
    // the shadowing own property must be deleted to restore them.
    if (uuidDescriptor)
      Object.defineProperty(crypto, 'randomUUID', uuidDescriptor);
    else delete (crypto as unknown as Record<string, unknown>).randomUUID;
    if (valuesDescriptor)
      Object.defineProperty(crypto, 'getRandomValues', valuesDescriptor);
    else delete (crypto as unknown as Record<string, unknown>).getRandomValues;
  }
});
it('mints a CSRF token for cold sessions before submitting', async () => {
  vi.mocked(submitProductRequest).mockResolvedValue();
  vi.mocked(getClientCsrfToken).mockReturnValue(null);
  vi.mocked(initializeCsrfToken).mockResolvedValue('csrf-minted-token');
  render(<ProductRequest query="iPhone 20" merchantSlug="ogabassey" />);
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  fireEvent.change(screen.getByLabelText('Email or phone number'), {
    target: { value: 'shopper@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toContain('Request sent')
  );
  expect(initializeCsrfToken).toHaveBeenCalledTimes(1);
  expect(submitProductRequest).toHaveBeenCalledWith(
    '/api/storefront/product-requests',
    expect.anything(),
    { csrfToken: 'csrf-minted-token' }
  );
});
it('reseeds the form and clears completion when the query changes', async () => {
  vi.mocked(submitProductRequest).mockResolvedValue();
  const { rerender } = render(
    <ProductRequest query="iPhone 20" merchantSlug="ogabassey" />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  fireEvent.change(screen.getByLabelText('Email or phone number'), {
    target: { value: 'shopper@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toContain('Request sent')
  );

  rerender(<ProductRequest query="Galaxy S30" merchantSlug="ogabassey" />);

  expect(screen.queryByRole('status')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  expect(screen.getByLabelText('Requested product')).toHaveProperty(
    'value',
    'Galaxy S30'
  );
});
it('keeps the draft when the query changes mid-edit', async () => {
  vi.mocked(submitProductRequest).mockResolvedValue();
  const { rerender } = render(
    <ProductRequest query="iPhone 20" merchantSlug="ogabassey" />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Request this product' }));
  fireEvent.change(screen.getByLabelText('Requested product'), {
    target: { value: 'iPhone 20 Pro Max' },
  });

  rerender(<ProductRequest query="Galaxy S30" merchantSlug="ogabassey" />);

  expect(screen.getByLabelText('Requested product')).toHaveProperty(
    'value',
    'iPhone 20 Pro Max'
  );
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
