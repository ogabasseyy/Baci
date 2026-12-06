import { describe, expect, it } from 'vitest';
import { canEditOrderGiglAddress } from './can-edit-order-gigl-address';

describe('canEditOrderGiglAddress', () => {
  it('allows editing unbooked orders and merchant-wallet quotes', () => {
    expect(canEditOrderGiglAddress({})).toBe(true);
    expect(
      canEditOrderGiglAddress({
        selected_quote_id: 'quote-1',
        shipping_funding_source: 'merchant_wallet',
      })
    ).toBe(true);
  });

  it('locks booked, tracked, customer-checkout, and unknown quoted orders', () => {
    expect(canEditOrderGiglAddress(undefined)).toBe(false);
    expect(canEditOrderGiglAddress({ shipment_id: 'ship-1' })).toBe(false);
    expect(canEditOrderGiglAddress({ tracking_number: 'TRK-1' })).toBe(false);
    expect(
      canEditOrderGiglAddress({ shipping_funding_source: 'customer_checkout' })
    ).toBe(false);
    expect(canEditOrderGiglAddress({ selected_quote_id: 'quote-1' })).toBe(
      false
    );
  });
});
