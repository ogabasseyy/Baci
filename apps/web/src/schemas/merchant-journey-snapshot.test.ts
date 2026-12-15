import { expect, it } from 'vitest';
import { merchantJourneySnapshot } from './merchant-journey-snapshot';

it('requires a published store and boolean feature settings', () => {
  const data = {
    resolution_status: 'found',
    merchant_data: { id: 'one', slug: 'ogabassey', is_published: true },
    feature_settings: {
      oxygen_enabled: null,
      customer_device_savings_enabled: true,
    },
  };
  expect(merchantJourneySnapshot.parse(data)).toEqual(data);
  for (const change of [
    { merchant_data: { ...data.merchant_data, is_published: false } },
    { feature_settings: { oxygen_enabled: 'true' } },
  ])
    expect(
      merchantJourneySnapshot.safeParse({ ...data, ...change }).success
    ).toBe(false);
});
