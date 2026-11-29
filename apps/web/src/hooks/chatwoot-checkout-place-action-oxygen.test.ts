import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  user: vi.fn(),
  staging: vi.fn(),
  availability: vi.fn(),
}));
vi.mock('@/config/oxygen-storefront-staging', () => ({
  isOxygenStorefrontStagingEnabled: mocks.staging,
}));
vi.mock(
  '@/components/storefront/ogabassey/pages/checkout/check-oxygen-storefront-availability',
  () => ({
    checkOxygenStorefrontAvailability: mocks.availability,
  })
);
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getUser: mocks.user } }),
}));
vi.mock('@/hooks/cart/shared-cart-checkout-client', async (importActual) => ({
  ...(await importActual<
    typeof import('@/hooks/cart/shared-cart-checkout-client')
  >()),
  prepareSharedCartCheckout: mocks.prepare,
}));

import {
  handleChatwootCheckoutPlace,
  resetChatwootCheckoutOrderMemory,
} from './chatwoot-checkout-place-action';
import {
  checkoutPlaceRequest,
  happyHandlers,
  lastResult,
  paths,
  placeInput,
  preparedCheckout,
  stubCheckoutFetch,
} from './chatwoot-checkout-test-fixtures';

describe('handleChatwootCheckoutPlace Oxygen admission & auth gating', () => {
  beforeEach(() => {
    resetChatwootCheckoutOrderMemory();
    mocks.prepare.mockReset();
    mocks.prepare.mockResolvedValue(preparedCheckout());
    mocks.staging.mockReturnValue(true);
    mocks.availability.mockResolvedValue(true);
    mocks.user.mockResolvedValue({
      data: { user: { email: 'ada@example.com' } },
      error: null,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['guest', 'auth_required'],
    ['different customer', 'auth_required'],
    ['outside staging without production admission', 'payment_unavailable'],
  ] as const)('refuses Oxygen before placing an order for %s', async (scenario, expectedCode) => {
    const { calls } = stubCheckoutFetch(happyHandlers());
    if (scenario === 'outside staging without production admission') {
      mocks.staging.mockReturnValue(false);
      mocks.availability.mockResolvedValue(false);
    } else {
      mocks.user.mockResolvedValue({
        data: {
          user: scenario === 'guest' ? null : { email: 'other@example.com' },
        },
        error: null,
      });
    }
    const input = placeInput({
      request: { ...checkoutPlaceRequest, paymentMethod: 'oxygen' },
    });
    await handleChatwootCheckoutPlace(input);
    expect(calls).toEqual([]);
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(lastResult(input)).toMatchObject({
      status: 'failed',
      code: expectedCode,
    });
  });

  it('allows Oxygen outside staging when production availability admits the merchant', async () => {
    mocks.staging.mockReturnValue(false);
    mocks.availability.mockResolvedValue(true);
    const { calls } = stubCheckoutFetch({
      ...happyHandlers(),
      '/api/orders': () => ({
        body: {
          order: {
            id: '60000000-0000-4000-8000-000000000001',
            order_number: 'ORD-1001',
            currency: 'NGN',
          },
          amountDueToGateway: 4650,
        },
      }),
    });
    const input = placeInput({
      request: { ...checkoutPlaceRequest, paymentMethod: 'oxygen' },
    });

    await handleChatwootCheckoutPlace(input);

    expect(mocks.availability).toHaveBeenCalledWith('merchant-1');
    expect(paths(calls)).toEqual(['/api/shipping/quotes', '/api/orders']);
    expect(lastResult(input)).toMatchObject({
      status: 'secure_handoff',
      href: '/payments/oxygen/60000000-0000-4000-8000-000000000001',
    });
  });
});
