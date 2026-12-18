// @vitest-environment jsdom

import type { CustomerInfo } from 'react-native-purchases';
import { describe, expect, it } from 'vitest';
import {
  extractRevenueCatErrorDetails,
  formatRevenueCatUserError,
  isProEntitlementKey,
  isProFromInfo,
} from './revenueCatStore.helpers';

function createCustomerInfo(active: Record<string, unknown>): CustomerInfo {
  return {
    entitlements: { active },
  } as CustomerInfo;
}

describe('isProFromInfo', () => {
  it('recognizes supported pro entitlement aliases case-insensitively', () => {
    expect(isProFromInfo(createCustomerInfo({ BACI_PRO: {} }))).toBe(true);
    expect(isProFromInfo(createCustomerInfo({ yearly: {} }))).toBe(true);
    expect(
      isProFromInfo(
        createCustomerInfo({ 'Baci - Ecommerce Website Builder Pro': {} })
      )
    ).toBe(true);
    expect(
      isProEntitlementKey('  Baci - Ecommerce Website Builder Pro  ')
    ).toBe(true);
    expect(isProEntitlementKey('free')).toBe(false);
  });

  it('returns false for missing or unrelated entitlements', () => {
    expect(isProFromInfo(null)).toBe(false);
    expect(isProFromInfo(createCustomerInfo({ free: {} }))).toBe(false);
  });
});

describe('extractRevenueCatErrorDetails', () => {
  it('extracts Error instances and RevenueCat metadata fields', () => {
    const err = Object.assign(new Error('StoreKit request failed'), {
      code: 2,
      readableErrorCode: 'STORE_PROBLEM_ERROR',
      underlyingErrorMessage: 'SKErrorDomain code 0',
    });

    expect(extractRevenueCatErrorDetails(err)).toEqual({
      code: 2,
      message: 'StoreKit request failed',
      readableErrorCode: 'STORE_PROBLEM_ERROR',
      underlyingErrorMessage: 'SKErrorDomain code 0',
    });
  });

  it('extracts plain RevenueCat error objects safely', () => {
    expect(
      extractRevenueCatErrorDetails({
        code: 'NETWORK_ERROR',
        message: '  Offline  ',
        readableErrorCode: 'NETWORK_ERROR',
        underlyingErrorMessage: 'NSURLErrorNotConnectedToInternet',
      })
    ).toEqual({
      code: 'NETWORK_ERROR',
      message: 'Offline',
      readableErrorCode: 'NETWORK_ERROR',
      underlyingErrorMessage: 'NSURLErrorNotConnectedToInternet',
    });
  });

  it('handles primitive and unknown error values without throwing', () => {
    expect(extractRevenueCatErrorDetails(null)).toEqual({
      message: 'Unknown RevenueCat error',
    });
    expect(extractRevenueCatErrorDetails(404)).toEqual({
      message: 'Unknown RevenueCat error',
    });
    expect(extractRevenueCatErrorDetails('Network timeout')).toEqual({
      message: 'Network timeout',
    });
  });
});

describe('formatRevenueCatUserError', () => {
  it('returns a friendly reload prompt for configure, customer_info, and offerings failures', () => {
    const rawError = new Error('Native module configuration failed');
    for (const stage of ['configure', 'customer_info', 'offerings'] as const) {
      const formatted = formatRevenueCatUserError(stage, rawError);
      expect(formatted).toBe('Plans are temporarily unavailable');
      expect(formatted).not.toContain('Native module configuration failed');
    }
  });

  it('preserves readable purchase messages and hides technical native errors', () => {
    expect(
      formatRevenueCatUserError('purchase', { message: 'Purchase failed' })
    ).toBe('Purchase failed');

    const masked = formatRevenueCatUserError(
      'purchase',
      new Error('Native module configuration failed')
    );
    expect(masked).toBe(
      "We couldn't complete your purchase right now. Please try again."
    );
    expect(masked).not.toContain('Native module');
  });

  it('formats restore failures cleanly', () => {
    expect(
      formatRevenueCatUserError('restore', new Error('Network unavailable'))
    ).toBe('Network unavailable');
    expect(formatRevenueCatUserError('restore', null)).toBe('Restore failed');
  });
});
