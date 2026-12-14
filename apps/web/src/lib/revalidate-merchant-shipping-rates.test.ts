import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRevalidateTag = vi.fn();

vi.mock('next/cache', () => ({
  revalidateTag: (...args: unknown[]) => mockRevalidateTag(...args),
}));

import {
  getMerchantShippingRatesCacheTag,
  revalidateMerchantShippingRates,
} from './revalidate-merchant-shipping-rates';
import {
  resetGiglBenchmarkDiscoveryCacheForTests,
  runGiglBenchmarkDiscovery,
} from './storefront-product/run-gigl-benchmark-discovery';

describe('revalidateMerchantShippingRates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetGiglBenchmarkDiscoveryCacheForTests();
  });

  it('expires the merchant-specific shipping rates cache tag and evicts only that merchant in-process GIGL tariff cache', async () => {
    const merchantId = '11111111-1111-4111-8111-111111111111';
    const otherMerchantId = '22222222-2222-4222-8222-222222222222';
    const runnerA = vi.fn(async () => [{ price: 6500 }]);
    const runnerB = vi.fn(async () => [{ price: 7200 }]);

    await runGiglBenchmarkDiscovery(
      `${merchantId}|ikeja|lagos|0.4|1000`,
      undefined,
      runnerA
    );
    await runGiglBenchmarkDiscovery(
      `${otherMerchantId}|ikeja|lagos|0.4|1000`,
      undefined,
      runnerB
    );
    expect(runnerA).toHaveBeenCalledTimes(1);
    expect(runnerB).toHaveBeenCalledTimes(1);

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

    await runGiglBenchmarkDiscovery(
      `${merchantId}|ikeja|lagos|0.4|1000`,
      undefined,
      runnerA
    );
    await runGiglBenchmarkDiscovery(
      `${otherMerchantId}|ikeja|lagos|0.4|1000`,
      undefined,
      runnerB
    );
    expect(runnerA).toHaveBeenCalledTimes(2);
    expect(runnerB).toHaveBeenCalledTimes(1);
  });

  it('ignores blank or invalid merchant identifiers', () => {
    revalidateMerchantShippingRates('   ');
    expect(mockRevalidateTag).not.toHaveBeenCalled();
  });
});
