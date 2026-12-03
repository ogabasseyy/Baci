import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveInvoiceStoreUrl } from '@/lib/invoice-store-url';
import { resolveReceiptPolicyLinks } from './receipt-policy-links';

vi.mock('@/lib/invoice-store-url', () => ({
  resolveInvoiceStoreUrl: vi.fn(async () => 'https://merchant.example.com'),
}));

describe('resolveReceiptPolicyLinks', () => {
  beforeEach(() => vi.clearAllMocks());

  it('defaults old settings to off even when both policies are published', async () => {
    expect(await resolveReceiptPolicyLinks('ogabassey', {})).toBeUndefined();
    expect(resolveInvoiceStoreUrl).not.toHaveBeenCalled();
  });

  it('includes only the enabled policy when a store publishes both policies', async () => {
    expect(
      await resolveReceiptPolicyLinks('ogabassey', {
        receipt_policy_links: { warranty: true, returns: false },
      })
    ).toEqual({ warranty: 'https://merchant.example.com/warranty' });
  });

  it('omits an enabled policy when its page has no content', async () => {
    expect(
      await resolveReceiptPolicyLinks('another-store', {
        receipt_policy_links: { warranty: true, returns: true },
        return_policy: { window_days: 14 },
      })
    ).toEqual({ returns: 'https://merchant.example.com/returns' });
  });
});
