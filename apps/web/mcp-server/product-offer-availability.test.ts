import { describe, expect, it } from 'vitest';
import { getMcpOfferAvailability } from './product-offer-availability';

describe('getMcpOfferAvailability', () => {
  it('binds finite zero and positive allocations while mapping MAX_SAFE_INTEGER sentinel to unbounded in_stock', () => {
    expect(getMcpOfferAvailability(0)).toEqual({
      availability: 'out_of_stock',
      isPurchasable: false,
      label: 'Out of Stock',
      publicQuantity: 0,
    });
    expect(getMcpOfferAvailability(3)).toEqual({
      availability: 'in_stock',
      isPurchasable: true,
      label: 'In Stock',
      publicQuantity: 3,
    });
    expect(getMcpOfferAvailability(Number.MAX_SAFE_INTEGER)).toEqual({
      availability: 'in_stock',
      isPurchasable: true,
      label: 'In Stock',
      publicQuantity: null,
    });
    expect(getMcpOfferAvailability(-1)).toEqual({
      availability: 'out_of_stock',
      isPurchasable: false,
      label: 'Out of Stock',
      publicQuantity: -1,
    });
  });
});
