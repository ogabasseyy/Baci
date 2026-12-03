import { describe, expect, it } from 'vitest';
import { getEnabledReceiptPolicyLinks } from './receipt-policy-selection';

describe('getEnabledReceiptPolicyLinks', () => {
  it('returns enabled, published links only', () => {
    expect(
      getEnabledReceiptPolicyLinks(
        {
          slug: 'example',
          trust_profile: {
            receipt_policy_links: { warranty: true, returns: false },
            warranty_policy: { summary: 'One year of cover' },
            return_policy: { window_days: 14 },
          },
        },
        'https://example.com'
      )
    ).toEqual({ warranty: 'https://example.com/warranty', returns: undefined });
  });
});
