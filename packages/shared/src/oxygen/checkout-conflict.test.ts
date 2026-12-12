import { describe, expect, it } from 'vitest';
import { openOxygenCheckoutOrderSchema } from './checkout-conflict';

describe('openOxygenCheckoutOrderSchema', () => {
  it('parses an open Oxygen order payload and coerces numeric totals', () => {
    const parsed = openOxygenCheckoutOrderSchema.parse({
      orderId: '11111111-1111-4111-8111-111111111111',
      orderNumber: 'ORD-261207-00QR-5',
      total: '250000',
      currency: 'NGN',
      stage: null,
      canCancel: true,
    });

    expect(parsed).toEqual({
      orderId: '11111111-1111-4111-8111-111111111111',
      orderNumber: 'ORD-261207-00QR-5',
      total: 250000,
      currency: 'NGN',
      stage: null,
      canCancel: true,
    });
  });

  it('rejects non-UUID orderId payloads', () => {
    expect(
      openOxygenCheckoutOrderSchema.safeParse({
        orderId: 'not-a-uuid',
        orderNumber: 'ORD-1',
        total: 1000,
      }).success
    ).toBe(false);
  });
});
