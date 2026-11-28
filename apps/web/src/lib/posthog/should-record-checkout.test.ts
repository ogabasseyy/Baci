import { describe, expect, it } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { shouldRecordCheckout } from '@/lib/posthog/should-record-checkout';

const otherStore = '11111111-1111-4111-8111-111111111111';

describe('shouldRecordCheckout', () => {
  it('records Ogabassey by default', () => {
    expect(shouldRecordCheckout(OGABASSEY_MERCHANT_ID, undefined)).toBe(true);
    expect(shouldRecordCheckout(OGABASSEY_MERCHANT_ID, '')).toBe(true);
    expect(shouldRecordCheckout(OGABASSEY_MERCHANT_ID, ' TRUE ')).toBe(true);
  });

  it.each([
    otherStore,
    'ogabassey',
    '',
    undefined,
    null,
  ])('never records the store identified as %s', (merchantId) => {
    expect(shouldRecordCheckout(merchantId, undefined)).toBe(false);
    expect(shouldRecordCheckout(merchantId, 'true')).toBe(false);
  });

  it.each([
    'false',
    'FALSE',
    ' false ',
    '0',
    'off',
    'flase',
  ])('records nothing when the setting is %s', (setting) => {
    expect(shouldRecordCheckout(OGABASSEY_MERCHANT_ID, setting)).toBe(false);
  });
});
