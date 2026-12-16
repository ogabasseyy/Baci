import { describe, expect, it, jest } from '@jest/globals';
import { checkTrackedOrderPaid } from './verify-order-payment-tracked-lookup';

function mockFetchResponse(body: unknown) {
  global.fetch = jest.fn(
    async () => new Response(JSON.stringify(body), { status: 200 })
  ) as unknown as typeof fetch;
}

describe('checkTrackedOrderPaid bnpl_approved and settlement guards', () => {
  it('accepts bnpl_approved when inventory_confirmed is true', async () => {
    mockFetchResponse({
      order: {
        currency: 'NGN',
        id: 'order-bnpl-1',
        inventory_confirmed: true,
        order_number: 'ORD-BNPL-1',
        payment_method: 'credit_direct',
        payment_status: 'bnpl_approved',
        shipping_status: 'pending',
        total: 120000,
      },
    });

    await expect(
      checkTrackedOrderPaid('order-bnpl-1', 'tok-1')
    ).resolves.toMatchObject({
      paid: true,
      total: 120000,
    });
  });

  it('keeps bnpl_approved pending when inventory_confirmed is false', async () => {
    mockFetchResponse({
      order: {
        currency: 'NGN',
        id: 'order-bnpl-2',
        inventory_confirmed: false,
        order_number: 'ORD-BNPL-2',
        payment_method: 'credit_direct',
        payment_status: 'bnpl_approved',
        shipping_status: 'pending',
        total: 120000,
      },
    });

    await expect(
      checkTrackedOrderPaid('order-bnpl-2', 'tok-2')
    ).resolves.toMatchObject({
      paid: false,
      pending: expect.objectContaining({ total: 120000 }),
    });
  });

  it('rejects cancelled shipping or proforma invoice rows even if payment_status is paid', async () => {
    mockFetchResponse({
      order: {
        id: 'order-cancelled-1',
        inventory_confirmed: true,
        payment_status: 'paid',
        shipping_status: 'cancelled',
        total: 50000,
      },
    });
    await expect(
      checkTrackedOrderPaid('order-cancelled-1', 'tok-3')
    ).resolves.toEqual({ paid: false, terminalFailure: 'cancelled' });

    mockFetchResponse({
      order: {
        id: 'order-proforma-1',
        inventory_confirmed: true,
        payment_method: 'invoice',
        payment_status: 'paid',
        shipping_status: 'pending',
        total: 50000,
      },
    });
    await expect(
      checkTrackedOrderPaid('order-proforma-1', 'tok-4')
    ).resolves.toMatchObject({
      paid: false,
      pending: expect.objectContaining({ total: 50000 }),
    });
  });
});
