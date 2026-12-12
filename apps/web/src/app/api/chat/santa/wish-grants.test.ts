import { beforeEach, expect, it, vi } from 'vitest';
import { issueSantaWishOffers, validateSantaWishOffer } from './wish-grants';

const mocks = vi.hoisted(() => ({ client: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/agentic/scoped-supabase', () => ({
  createAgenticScopedSupabaseClient: mocks.client,
}));
const tenant = {
  merchantId: 'a1789269-dcc6-4179-8569-a29b2fb9700f',
  merchantSlug: 'test-store',
  businessName: 'Test',
  currencyCode: 'NGN',
  priceNegotiationEnabled: true,
  agenticCheckoutEnabled: true,
};
const offer = {
  productId: 'c84ecc47-61ac-4763-a033-0e95e095f43c',
  slug: 'demo',
  name: 'Demo',
  catalogPrice: 100000,
  grantedPrice: 98000.25,
  currency: 'NGN',
};
const santaOfferId = '5300c1bf-81bb-4867-b5c1-ecece7a5beb1';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.client.mockReturnValue({ rpc: mocks.rpc });
});
it('uses only verified merchant context and preserves database time and exact kobo', async () => {
  mocks.rpc.mockResolvedValueOnce({
    data: [
      {
        productId: offer.productId,
        santaOfferId,
        expiresAt: '2026-12-26T08:00:00+01:00',
      },
    ],
    error: null,
  });
  await expect(issueSantaWishOffers(tenant, [offer])).resolves.toEqual([
    { ...offer, santaOfferId, expiresAt: '2026-12-26T07:00:00.000Z' },
  ]);
  expect(mocks.client).toHaveBeenCalledWith({
    merchantId: tenant.merchantId,
    merchantSlug: tenant.merchantSlug,
  });
  expect(mocks.rpc).toHaveBeenCalledWith('issue_santa_wish_offers', {
    p_offers: [
      {
        productId: offer.productId,
        currency: 'NGN',
        catalogUnitPriceMinor: 10000000,
        grantedUnitPriceMinor: 9800025,
      },
    ],
  });
});
it.each([
  { catalogPrice: 100000.001 },
  { grantedPrice: 98000.001 },
  { currency: 'USD' },
])('refuses invalid terms before issuance %o', async (patch) => {
  await expect(
    issueSantaWishOffers(tenant, [{ ...offer, ...patch }])
  ).rejects.toThrow();
  expect(mocks.client).not.toHaveBeenCalled();
});
it('fails closed on a database error or non-boolean response', async () => {
  mocks.rpc
    .mockResolvedValueOnce({ data: true, error: { message: 'unavailable' } })
    .mockResolvedValueOnce({ data: 'true', error: null });
  await expect(
    validateSantaWishOffer(tenant, { ...offer, santaOfferId })
  ).rejects.toThrow('Santa grant check unavailable');
  await expect(
    validateSantaWishOffer(tenant, { ...offer, santaOfferId })
  ).resolves.toBe(false);
});
it('rejects duplicate server references for distinct items', async () => {
  const second = {
    ...offer,
    productId: '6820ec5e-fdc4-4727-981b-a7dfe373502c',
  };
  mocks.rpc.mockResolvedValueOnce({
    data: [offer, second].map(({ productId }) => ({
      productId,
      santaOfferId,
      expiresAt: '2026-12-26T00:00:00Z',
    })),
    error: null,
  });
  await expect(issueSantaWishOffers(tenant, [offer, second])).rejects.toThrow();
});
