import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CountryPage, {
  generateMetadata as countryMetadata,
} from './brands/[familySlug]/[countrySlug]/page';
import BrandPage, {
  generateMetadata as brandMetadata,
} from './brands/[familySlug]/page';

const { notFound, redirect } = vi.hoisted(() => ({
  notFound: () => {
    throw new Error('not found');
  },
  redirect: (url: string) => {
    throw new Error(`redirect to ${url}`);
  },
}));
vi.mock('next/navigation', () => ({ notFound, redirect }));
vi.mock('next/headers', () => ({
  headers: async () =>
    new Headers({ host: 'ogabassey.com', 'x-custom-domain': 'ogabassey.com' }),
}));
vi.mock('next/link', () => ({
  default: ({
    prefetch: _,
    ...props
  }: ComponentProps<'a'> & { prefetch?: boolean }) => <a {...props} />,
}));
vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: async (slug: string) => ({
    slug,
    custom_domain: 'ogabassey.com',
  }),
}));

beforeEach(() => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW', 'true');
  vi.stubEnv(
    'OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS',
    '{"2844":1027,"2068":1005}'
  );
});
afterEach(() => vi.unstubAllEnvs());

function props(
  familySlug: string,
  countrySlug?: string,
  query = {},
  slug = 'ogabassey'
) {
  return {
    params: Promise.resolve({ slug, familySlug, countrySlug }),
    searchParams: Promise.resolve(query),
  };
}

it('renders crawlable country links and sends dropdown selection to the country URL', async () => {
  const page = props('nintendo-eshop');
  await expect(brandMetadata(page)).resolves.toMatchObject({
    robots: { index: true },
  });
  const html = renderToStaticMarkup(await BrandPage(page));
  expect(html).toContain('name="country"');
  expect(html).toContain('/gift-cards/brands/nintendo-eshop/us');
  expect(html).toContain('/gift-cards/brands/nintendo-eshop/fr');
  await expect(
    BrandPage(props('nintendo-eshop', undefined, { country: 'fr' }))
  ).rejects.toThrow('redirect to /gift-cards/brands/nintendo-eshop/fr');
});

it('gives amount selections the same canonical and preserves the existing checkout link', async () => {
  const page = props('playstation-store', 'us', { amount: '10' });
  await expect(countryMetadata(page)).resolves.toMatchObject({
    robots: { index: true },
    alternates: {
      canonical: 'https://ogabassey.com/gift-cards/brands/playstation-store/us',
    },
  });
  const html = renderToStaticMarkup(await CountryPage(page));
  expect(html).toContain('PlayStation account set to United States');
  expect(html).toContain('?amount=10');
  expect(html).toContain('/gift-cards/buy/playstation-store-us-gift-card-10');
  expect(html).toContain('BreadcrumbList');
  expect(html).not.toContain('"@type":"Offer"');
});

it('keeps unapproved markets out of the index and shows their correct currency', async () => {
  const page = props('nintendo-eshop', 'fr', { amount: '15' });
  await expect(countryMetadata(page)).resolves.toMatchObject({
    robots: { index: false },
  });
  const html = renderToStaticMarkup(await CountryPage(page));
  expect(html).toContain('Nintendo Account set to France');
  expect(html).toContain('€15.00');
  expect(html).toContain('A naira price is currently unavailable');
  expect(html).not.toContain('View naira price for');
});

it('rejects unknown markets and non-Ogabassey storefronts', async () => {
  await expect(CountryPage(props('xbox', 've'))).rejects.toThrow('not found');
  await expect(
    BrandPage(props('xbox', undefined, {}, 'another-store'))
  ).rejects.toThrow('not found');
});
