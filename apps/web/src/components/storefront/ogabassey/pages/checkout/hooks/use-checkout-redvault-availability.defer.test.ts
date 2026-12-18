import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCheckoutRedvaultAvailability } from './use-checkout-redvault-availability';

const { mockUseAvailability, mockUseCustomerSession } = vi.hoisted(() => ({
  mockUseAvailability: vi.fn(),
  mockUseCustomerSession: vi.fn(),
}));

vi.mock('./use-redvault-payment-availability', () => ({
  useRedvaultPaymentAvailability: mockUseAvailability,
}));

vi.mock('./use-storefront-customer-session', () => ({
  useStorefrontCustomerSession: mockUseCustomerSession,
}));

const waitForResolvedAuthenticated = vi.fn();

describe('useCheckoutRedvaultAvailability session deferral', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAvailability.mockReturnValue({
      available: false,
      reason: 'unavailable',
    });
  });

  it('defers REDVAULT availability fetches while the customer session is loading', () => {
    mockUseCustomerSession.mockReturnValue({
      accountId: null,
      revision: 1,
      status: 'loading',
      waitForResolvedAuthenticated,
    });
    renderHook(() =>
      useCheckoutRedvaultAvailability({
        cartItems: [{ id: 'pilot-product', quantity: 1 }],
        merchantId: 'merchant',
        merchantSlug: 'store',
        userId: null,
      })
    );
    expect(mockUseAvailability).toHaveBeenCalledWith(
      'merchant',
      'pilot-product',
      ':loading:1:pilot-product:1:::',
      '::pilot-product:1:::',
      true
    );
  });
});
