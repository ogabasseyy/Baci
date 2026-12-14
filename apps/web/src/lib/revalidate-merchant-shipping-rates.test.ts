import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRevalidateTag = vi.fn();

vi.mock('next/cache', () => ({
  revalidateTag: (...args: unknown[]) => mockRevalidateTag(...args),
}));

import {
  getMerchantShippingRatesCacheTag,
  revalidateMerchantShippingRates,
} from './revalidate-merchant-shipping-rates';

describe('revalidateMerchantShippingRates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('expires the merchant-specific shipping rates cache tag immediately for valid UUIDs', () => {
    const merchantId = '11111111-1111-4111-8111-111111111111';
    revalidateMerchantShippingRates(merchantId);

    expect(mockRevalidateTag).toHaveBeenCalledTimes(1);
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      getMerchantShippingRatesCacheTag(merchantId),
      { expire: 0 }
    );
    expect(mockRevalidateTag).not.toHaveBeenCalledWith(
      'gigl-schema-shipping-rates',
      expect.anything()
    );
  });

  it('ignores blank or invalid merchant identifiers', () => {
    revalidateMerchantShippingRates('   ');
    expect(mockRevalidateTag).not.toHaveBeenCalled();
  });
});
