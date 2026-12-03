import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveInvoiceStoreUrl } from '@/lib/invoice-store-url';
import { createPublicClient } from '@/lib/supabase/public';
import {
  loadPublicDocumentPolicyLinks,
  resolveReceiptPolicyLinks,
} from './receipt-policy-links';

vi.mock('@/lib/invoice-store-url', () => ({
  resolveInvoiceStoreUrl: vi.fn(async () => 'https://merchant.example.com'),
}));

vi.mock('@/lib/supabase/public', () => ({ createPublicClient: vi.fn() }));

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

function mockPublishedStore() {
  const row = {
    slug: 'ogabassey',
    trust_profile: { receipt_policy_links: { warranty: true } },
  };
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
  };
  vi.mocked(createPublicClient).mockReturnValueOnce({
    from: () => query,
  } as unknown as ReturnType<typeof createPublicClient>);
  return row.slug;
}

it('normalizes the public document policy base URL', async () => {
  const slug = mockPublishedStore();
  vi.mocked(resolveInvoiceStoreUrl).mockResolvedValueOnce(
    'https://merchant.example.com/'
  );
  expect(await loadPublicDocumentPolicyLinks(slug)).toMatchObject({
    receiptPolicyLinks: { warranty: 'https://merchant.example.com/warranty' },
  });
});

it('omits optional public links when domain resolution exceeds the deadline', async () => {
  vi.useFakeTimers();
  try {
    const slug = mockPublishedStore();
    const resolveDomain = vi.mocked(resolveInvoiceStoreUrl);
    resolveDomain.mockClear();
    resolveDomain.mockReturnValueOnce(new Promise(() => {}));

    const links = loadPublicDocumentPolicyLinks(slug, 50);
    await vi.advanceTimersByTimeAsync(50);
    expect(resolveDomain).toHaveBeenCalledWith(slug);
    await expect(links).resolves.toEqual({});
  } finally {
    vi.useRealTimers();
  }
});
