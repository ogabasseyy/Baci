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
