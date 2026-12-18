import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: vi.fn(),
  getMerchantIdForApiUser: vi.fn(),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn(),
}));

vi.mock('@/lib/expo-push', () => ({
  notifyOrderStatusChange: vi.fn(),
}));

vi.mock('@/lib/insurance/notify-activate-protection', () => ({
  maybeNotifyActivateProtection: vi.fn(),
}));

vi.mock('@/lib/order-queries', () => ({
  ORDER_COLUMNS: 'id, shipping_status, shipping_provider, tracking_number',
  ORDER_WITH_ITEMS_QUERY: 'id',
}));

vi.mock('@/lib/payments/ensure-paid-order-inventory-confirmed', () => ({
  ensurePaidOrderInventoryConfirmed: vi.fn(),
  isSerializedInventoryUnavailableError: () => false,
  rollbackOrderStatusAfterInventoryConfirmationFailure: vi.fn(),
  SerializedInventoryUnavailableError: class extends Error {},
}));

vi.mock('@/lib/payments/file-inventory-confirmation-review', () => ({
  fileInventoryConfirmationFailureReview: vi.fn(),
}));

vi.mock('@/lib/shipping/run-claimed-order-wallet-or-checkout-booking', () => ({
  runClaimedOrderWalletOrCheckoutBooking: vi.fn(),
}));

vi.mock('@/lib/shipping/load-order-gigl-settled-retained-amount', () => ({
  loadOrderGiglSettledRetainedAmount: vi.fn(),
}));

vi.mock('@/lib/shipping/order-shipment-booking-lock', () => ({
  claimOrderShipmentBooking: vi.fn(),
  clearOrderShipmentBookingLock: vi.fn(),
}));

vi.mock('@/lib/shipping/order-shipment-booking-utils', () => ({
  isShippingProviderCode: () => false,
  OrderShipmentBookingError: class extends Error {},
}));

import { authenticateApiRequest } from '@/lib/api-auth';
import { PATCH } from './route';
import {
  createCancelledTransitionHarness,
  createMockUser,
  createPatchRequest,
  type ExistingOrderFixture,
  setupCancelledTransitionMocks,
} from './route.cancelled-transition.test-support';

describe('PATCH /api/orders/[id] delivered_at stamping', () => {
  beforeEach(() => {
    setupCancelledTransitionMocks();
  });

  it('stamps delivered_at when transitioning to delivered without an existing delivered_at', async () => {
    const { supabase, ordersUpdate } = createCancelledTransitionHarness(
      {
        id: 'order-1',
        order_number: 'BACI-001',
        shipping_status: 'shipped',
        delivered_at: null,
        payment_status: 'paid',
        is_credit_order: false,
        customer_id: null,
        selected_quote_id: null,
        shipping_provider: null,
        tracking_number: null,
        shipment_id: null,
      } as unknown as ExistingOrderFixture,
      {
        id: 'order-1',
        shipping_status: 'delivered',
        shipping_provider: null,
        tracking_number: null,
      }
    );
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      error: null,
      user: createMockUser(),
      supabase,
    });

    const response = await PATCH(
      createPatchRequest({ shipping_status: 'delivered' }),
      { params: Promise.resolve({ id: 'order-1' }) }
    );

    expect(response.status).toBe(200);
    expect(ordersUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        shipping_status: 'delivered',
        delivered_at: expect.any(String),
      })
    );
  });

  it('preserves existing delivered_at when already populated', async () => {
    const { supabase, ordersUpdate } = createCancelledTransitionHarness(
      {
        id: 'order-2',
        order_number: 'BACI-002',
        shipping_status: 'delivered',
        delivered_at: '2026-12-05T10:00:00Z',
        payment_status: 'paid',
        is_credit_order: false,
        customer_id: null,
        selected_quote_id: null,
        shipping_provider: null,
        tracking_number: null,
        shipment_id: null,
      } as unknown as ExistingOrderFixture,
      {
        id: 'order-2',
        shipping_status: 'completed',
        shipping_provider: null,
        tracking_number: null,
      }
    );
    vi.mocked(authenticateApiRequest).mockResolvedValue({
      error: null,
      user: createMockUser(),
      supabase,
    });

    const response = await PATCH(
      createPatchRequest({ shipping_status: 'completed' }),
      { params: Promise.resolve({ id: 'order-2' }) }
    );

    expect(response.status).toBe(200);
    const updateArg = (
      ordersUpdate.mock.calls[0] as unknown[] | undefined
    )?.[0] as Record<string, unknown>;
    expect(updateArg.shipping_status).toBe('completed');
    expect(updateArg).not.toHaveProperty('delivered_at');
  });
});
