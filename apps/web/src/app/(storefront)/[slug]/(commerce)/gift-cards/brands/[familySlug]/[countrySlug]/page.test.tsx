import { afterEach, expect, it, vi } from 'vitest';
import { generateMetadata } from './page';

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: async () => ({
    slug: 'ogabassey',
    custom_domain: 'ogabassey.com',
    is_published: true,
  }),
}));
afterEach(() => vi.unstubAllEnvs());

it('keeps UK amounts on the excluded country canonical', async () => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'true');
  const metadata = await generateMetadata({
    params: Promise.resolve({
      slug: 'ogabassey',
      familySlug: 'nintendo-eshop',
      countrySlug: 'gb',
    }),
    searchParams: Promise.resolve({ amount: '15' }),
  });
  const canonical = 'https://ogabassey.com/gift-cards/brands/nintendo-eshop/gb';
  expect(metadata).toMatchObject({
    alternates: { canonical },
    openGraph: { url: canonical },
    robots: { index: false, follow: true, googleBot: { index: false } },
  });
});
