import { expect, it, vi } from 'vitest';
import {
  createOrderRequest,
  getLatestRpc,
  omitNegotiationDiscountAllocations,
  POST,
  resetOrderRouteMocks,
} from './route.transaction-discount-fixtures.test-support';

type ServerModule = typeof import('next/server');
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<ServerModule>()),
  after: vi.fn(),
}));

it('binds the code to the order without a cash discount', async () => {
  resetOrderRouteMocks(undefined, 'ogabassey');
  omitNegotiationDiscountAllocations();
  const result = await POST(
    createOrderRequest({ source: 'online_store', discount_code: '@ada' })
  );
  expect(result.status).toBe(201);
  expect(getLatestRpc()).toHaveBeenCalledWith(
    'create_storefront_order',
    expect.objectContaining({
      p_discount_amount: 0,
      p_notes: 'Share & Earn @ADA',
    })
  );
});
it('rejects a gift combined with a negotiated price', async () => {
  resetOrderRouteMocks(undefined, 'ogabassey');
  expect(
    (
      await POST(
        createOrderRequest({ source: 'online_store', discount_code: '@ada' })
      )
    ).status
  ).toBe(400);
});
it('does not pass a fabricated referral marker from ordinary notes', async () => {
  resetOrderRouteMocks();
  omitNegotiationDiscountAllocations();
  const response = await POST(
    createOrderRequest({ source: 'online_store', notes: 'Share & Earn @ADA' })
  );
  expect(response.status).toBe(400);
});

it.each([
  ['pod', false],
  ['pay_on_delivery', true],
] as const)('checks the gift before creating a %s order', async (payment_method, eligible) => {
  resetOrderRouteMocks(undefined, 'ogabassey');
  omitNegotiationDiscountAllocations();
  const rpc = getLatestRpc();
  rpc.mockResolvedValueOnce({ data: eligible, error: null });
  const response = await POST(
    createOrderRequest({
      source: 'online_store',
      discount_code: '@ada',
      payment_method,
    })
  );
  expect(rpc).toHaveBeenCalledWith(
    'share_gift_pod_eligible',
    expect.objectContaining({
      p_products: ['p-mac'],
      p_subtotal: 980,
      p_currency: 'NGN',
    })
  );
  expect(response.status).toBe(eligible ? 201 : 400);
  if (!eligible)
    expect(rpc).not.toHaveBeenCalledWith(
      'create_storefront_order',
      expect.anything()
    );
});

it('passes a committed POD gift retry to the order RPC after the offer is disabled', async () => {
  resetOrderRouteMocks(undefined, 'ogabassey');
  omitNegotiationDiscountAllocations();
  const rpc = getLatestRpc();
  const request = createOrderRequest({
    source: 'online_store',
    discount_code: '@ada',
    payment_method: 'pod',
  });
  request.headers.set('Idempotency-Key', 'retry-committed-gift-order-123456');
  const snapshot = await import('@/lib/checkout/has-existing-checkout-order');
  const lookup = vi
    .spyOn(snapshot, 'loadCheckoutReplaySnapshot')
    .mockResolvedValue({
      orderId: 'existing',
      conditionPriceOverrides: new Map(),
    });
  try {
    await POST(request);
    expect(lookup).toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith(
      'share_gift_pod_eligible',
      expect.anything()
    );
    expect(rpc).toHaveBeenCalledWith(
      'create_storefront_order',
      expect.objectContaining({
        p_notes: 'Share & Earn @ADA',
        p_checkout_request_hash: expect.any(String),
        p_checkout_idempotency_key: 'retry-committed-gift-order-123456',
      })
    );
  } finally {
    lookup.mockRestore();
  }
});

it('still validates the gift for a new POD order with an idempotency key', async () => {
  resetOrderRouteMocks(undefined, 'ogabassey');
  omitNegotiationDiscountAllocations();
  const rpc = getLatestRpc();
  const request = createOrderRequest({
    source: 'online_store',
    discount_code: '@ada',
    payment_method: 'pod',
  });
  request.headers.set('Idempotency-Key', 'new-gift-order-key-123456');
  const snapshot = await import('@/lib/checkout/has-existing-checkout-order');
  const lookup = vi
    .spyOn(snapshot, 'loadCheckoutReplaySnapshot')
    .mockResolvedValue(null);
  try {
    rpc.mockResolvedValueOnce({ data: false, error: null });
    expect((await POST(request)).status).toBe(400);
    expect(rpc).toHaveBeenCalledWith(
      'share_gift_pod_eligible',
      expect.anything()
    );
    expect(rpc).not.toHaveBeenCalledWith(
      'create_storefront_order',
      expect.anything()
    );
  } finally {
    lookup.mockRestore();
  }
});
