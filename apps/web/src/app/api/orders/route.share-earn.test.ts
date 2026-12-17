import { expect, it } from 'vitest';
import {
  createOrderRequest,
  getLatestRpc,
  omitNegotiationDiscountAllocations,
  POST,
  resetOrderRouteMocks,
} from './route.transaction-discount-fixtures.test-support';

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
