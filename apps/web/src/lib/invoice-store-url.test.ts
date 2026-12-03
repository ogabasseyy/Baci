import { describe, expect, it, vi } from 'vitest';
import { getCustomDomainForSlug } from '@/lib/domain-cache-simple';
import { resolveInvoiceStoreUrl } from './invoice-store-url';

vi.mock('@/lib/domain-cache-simple', () => ({
  getCustomDomainForSlug: vi.fn(),
}));

describe('resolveInvoiceStoreUrl', () => {
  it('uses the merchant’s canonical custom domain for document links', async () => {
    vi.mocked(getCustomDomainForSlug).mockResolvedValueOnce('shop.example.com');
    expect(await resolveInvoiceStoreUrl('shop')).toBe(
      'https://shop.example.com'
    );
    expect(getCustomDomainForSlug).toHaveBeenCalledWith('shop');
  });
});
