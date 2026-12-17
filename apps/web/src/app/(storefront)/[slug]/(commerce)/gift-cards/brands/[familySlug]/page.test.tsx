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

it('indexes the Xbox brand at its own URL', async () => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'true');
  const metadata = await generateMetadata({
    params: Promise.resolve({ slug: 'ogabassey', familySlug: 'xbox' }),
    searchParams: Promise.resolve({}),
  });
  const canonical = 'https://ogabassey.com/gift-cards/brands/xbox';
  expect(metadata).toMatchObject({
    alternates: { canonical },
    openGraph: { url: canonical },
    robots: { index: true, follow: true, googleBot: { index: true } },
  });
});
