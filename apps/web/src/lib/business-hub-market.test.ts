import { expect, it } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { businessHubMarket } from './business-hub-market';

it.each([
  ['United States', 'USD', true],
  ['us', 'usd', true],
  ['NG', 'NGN', false],
  ['NG', 'USD', false],
  ['US', 'NGN', false],
  ['US', undefined, false],
  ['Canada', 'CAD', false],
])('checks the configured domestic market for %s and %s', (country, payout_currency, enabled) => {
  expect(businessHubMarket({ country, payout_currency })?.enabled).toBe(
    enabled
  );
});
it('never infers a market from currency alone', () => {
  expect(businessHubMarket({ payout_currency: 'USD' })).toBeUndefined();
});

it.each([
  ['Nigeria', 'NGN', true],
  ['NG', 'USD', false],
  ['NG', undefined, false],
  ['CA', 'NGN', false],
] as const)('scopes the Ogabassey pilot to Nigeria and NGN (%s, %s)', (country, payout_currency, enabled) => {
  expect(
    businessHubMarket({ id: OGABASSEY_MERCHANT_ID, country, payout_currency })
      ?.enabled
  ).toBe(enabled);
});
