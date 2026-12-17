import { afterEach, expect, it, vi } from 'vitest';
import { resolveCatalogTenant } from './catalog-tenant';

const find = vi.hoisted(() => vi.fn());
vi.mock('@/lib/storefront-merchant', () => ({
  resolveStorefrontMerchantFromRequest: find,
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
it('binds only a published recognized host with a valid currency to read-only service', async () => {
  const request = new Request('https://shop.example/', {
    headers: { host: 'shop.example' },
  });
  const merchant = {
    id: 'b',
    slug: 'store-b',
    business_name: 'Store B',
    payout_currency: 'GHS',
    is_published: true,
  };
  vi.stubEnv('EKAETTE_DEVICE_MERCHANT_IDS', 'b');
  find.mockResolvedValue({ success: true, merchant });
  expect(await resolveCatalogTenant(request)).toMatchObject({
    merchantId: 'b',
    currencyCode: 'GHS',
    agenticCheckoutEnabled: false,
    priceNegotiationEnabled: false,
  });
  for (const override of [
    { id: 'other' },
    { payout_currency: null },
    { slug: 'ogabassey' },
    { is_published: false },
  ]) {
    find.mockResolvedValue({
      success: true,
      merchant: { ...merchant, ...override },
    });
    expect(await resolveCatalogTenant(request)).toBeNull();
  }
});
