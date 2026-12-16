import { afterEach, expect, it, vi } from 'vitest';
import { getGiftCardHubMetadata } from './get-gift-card-hub-metadata';

const { merchant } = vi.hoisted(() => ({ merchant: vi.fn() }));
vi.mock('@/lib/cached-data', () => ({ getRequestScopedMerchant: merchant }));

afterEach(() => {
  vi.unstubAllEnvs();
  merchant.mockReset();
});

it('indexes an enabled published Gift Cards page with the merchant canonical', async () => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'true');
  merchant.mockResolvedValue({
    slug: 'ogabassey',
    custom_domain: 'ogabassey.com',
  });
  await expect(getGiftCardHubMetadata('ogabassey')).resolves.toMatchObject({
    alternates: { canonical: 'https://ogabassey.com/gift-cards' },
    robots: { index: true, follow: true, googleBot: { index: true } },
  });
});

it('keeps the hub out of search if the catalog flag is off or the store is unpublished', async () => {
  merchant.mockResolvedValue({ slug: 'ogabassey', is_published: false });
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'true');
  await expect(getGiftCardHubMetadata('ogabassey')).resolves.toMatchObject({
    robots: { index: false },
  });
  merchant.mockResolvedValue({ slug: 'ogabassey' });
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'false');
  await expect(getGiftCardHubMetadata('ogabassey')).resolves.toMatchObject({
    robots: { index: false },
  });
});
