import { describe, expect, it, jest } from '@jest/globals';

const mockGetPostHog = jest.fn<() => { getDistinctId?: () => string } | null>();
const mockAccount = { id: null as string | null };

jest.mock('./analytics-core', () => ({
  getPostHog: () => mockGetPostHog(),
}));
jest.mock('./storefront-measurement', () => ({
  storefrontMeasurement: {
    get account() {
      return mockAccount;
    },
  },
}));

import { resolveCheckoutAnalyticsDistinctId } from './orders-analytics-distinct-id';

describe('resolveCheckoutAnalyticsDistinctId', () => {
  it('prefers the active PostHog SDK distinct ID over measurement and auth fallback', () => {
    mockAccount.id = 'auth-user-1';
    mockGetPostHog.mockReturnValue({ getDistinctId: () => 'sdk-distinct-9' });

    expect(resolveCheckoutAnalyticsDistinctId('auth-user-2')).toBe(
      'sdk-distinct-9'
    );
  });

  it('falls back to storefrontMeasurement.account.id then authenticated userId and drops email-like values', () => {
    mockGetPostHog.mockReturnValue(null);
    mockAccount.id = 'auth-user-1';
    expect(resolveCheckoutAnalyticsDistinctId('auth-user-2')).toBe(
      'auth-user-1'
    );

    mockAccount.id = null;
    expect(resolveCheckoutAnalyticsDistinctId('auth-user-2')).toBe(
      'auth-user-2'
    );
    expect(
      resolveCheckoutAnalyticsDistinctId('buyer@example.com')
    ).toBeUndefined();
  });
});
