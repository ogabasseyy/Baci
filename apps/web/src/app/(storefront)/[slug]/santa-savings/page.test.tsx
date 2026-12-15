import { render, screen } from '@testing-library/react';
import type { ComponentProps, ReactElement } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import SantaSavingsPage, { generateMetadata } from './page';

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  merchant: vi.fn(),
  category: vi.fn(),
  categoryMetadata: vi.fn(),
}));

vi.mock('next/headers', () => ({ headers: mocks.headers }));
vi.mock('next/link', () => ({
  default: ({ children, href, className }: ComponentProps<'a'>) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: mocks.merchant,
}));
vi.mock('../(catalog)/(listing)/[category]/page', () => ({
  default: mocks.category,
  generateMetadata: mocks.categoryMetadata,
}));

const ogabassey = {
  id: OGABASSEY_MERCHANT_ID,
  slug: 'ogabassey',
  custom_domain: 'ogabassey.com',
  is_published: true,
};

function makePageProps(slug: string) {
  return {
    params: Promise.resolve({ slug }),
    searchParams: Promise.resolve({ filter: 'example' }),
  };
}

async function renderPage(props: ReturnType<typeof makePageProps>) {
  // Resolve the async Server Component inside the request's Suspense boundary.
  const runtime = SantaSavingsPage(props).props.children as ReactElement<
    typeof props,
    (input: typeof props) => Promise<ReactElement>
  >;
  render(await runtime.type(runtime.props));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.headers.mockResolvedValue(new Headers({ host: 'localhost:3000' }));
  mocks.merchant.mockResolvedValue(ogabassey);
  mocks.category.mockReturnValue(<h1>Store category</h1>);
  mocks.categoryMetadata.mockResolvedValue({ title: 'Store category' });
});

it.each([
  {
    slug: 'ogabassey',
    headers: new Headers({ host: 'localhost:3000' }),
    enquiriesLink: '/ogabassey/black-friday#wishes',
    canonical: 'http://localhost:3000/ogabassey/santa-savings',
  },
  {
    slug: 'ogabassey.com',
    headers: new Headers({ host: 'ogabassey.com' }),
    enquiriesLink: '/black-friday#wishes',
    canonical: 'https://ogabassey.com/santa-savings',
  },
  {
    slug: 'ogabassey',
    headers: new Headers({
      host: 'ogabassey.com',
      'x-custom-domain': 'ogabassey.com',
    }),
    enquiriesLink: '/black-friday#wishes',
    canonical: 'https://ogabassey.com/santa-savings',
  },
])('serves published Ogabassey and preserves navigation for $slug', async ({
  slug,
  headers,
  enquiriesLink,
  canonical,
}) => {
  mocks.headers.mockResolvedValue(headers);
  const props = makePageProps(slug);

  await renderPage(props);

  expect(mocks.merchant).toHaveBeenCalledWith(slug);
  expect(
    screen.getByRole('heading', { name: 'Santa Savings Challenge' })
  ).toBeInTheDocument();
  expect(
    screen.getByRole('link', { name: 'Santa campaign enquiries' })
  ).toHaveAttribute('href', enquiriesLink);
  const title = 'Santa Savings Challenge | Ogabassey';
  const image = {
    url: 'https://ogabassey.com/social/santa-savings-2026-v1.jpg',
    alt: 'Santa Savings Challenge, 7–25 December 2026, in the Ogabassey app',
  };
  const description = expect.stringContaining('7–25 December 2026');
  expect(await generateMetadata(props)).toMatchObject({
    title: { absolute: title },
    description,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: 'Ogabassey',
      images: [{ ...image, width: 1200, height: 630, type: 'image/jpeg' }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
    },
  });
  expect(mocks.category).not.toHaveBeenCalled();
  expect(mocks.categoryMetadata).not.toHaveBeenCalled();
});

it.each([
  {
    reason: 'another merchant',
    merchant: { ...ogabassey, id: 'other-id', slug: 'another-shop' },
  },
  {
    reason: 'an unpublished merchant',
    merchant: { ...ogabassey, is_published: false },
  },
  { reason: 'an unknown merchant', merchant: null },
])('preserves the category fallback for $reason', async ({ merchant }) => {
  mocks.merchant.mockResolvedValue(merchant);
  const props = makePageProps(merchant?.slug ?? 'unknown-store');

  await renderPage(props);

  expect(screen.getByRole('heading', { name: 'Store category' })).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: 'Santa Savings Challenge' })
  ).not.toBeInTheDocument();
  expect(await generateMetadata(props)).toEqual({ title: 'Store category' });
  const expectedParams = {
    slug: merchant?.slug ?? 'unknown-store',
    category: 'santa-savings',
  };
  const categoryProps = mocks.category.mock.calls[0]?.[0];
  await expect(categoryProps.params).resolves.toEqual(expectedParams);
  expect(categoryProps.searchParams).toBe(props.searchParams);
  const categoryMetadataProps = mocks.categoryMetadata.mock.calls[0]?.[0];
  await expect(categoryMetadataProps.params).resolves.toEqual(expectedParams);
  expect(categoryMetadataProps.searchParams).toBe(props.searchParams);
});

it.each([
  [
    '1a_02c0b105',
    '?utm_source=ogabassey&utm_medium=email&utm_campaign=santa_2026&utm_content=1a_02c0b105',
  ],
  ['anything-private', ''],
])('forwards only validated email attribution %s', async (tag, expected) => {
  await renderPage({
    ...makePageProps('ogabassey'),
    searchParams: Promise.resolve({
      filter: 'example',
      utm_source: 'ogabassey',
      utm_medium: 'email',
      utm_campaign: 'santa_2026',
      utm_content: tag,
      token: 'secret',
    }),
  });
  expect(
    screen.getByRole('link', { name: 'Open challenge in the app' })
  ).toHaveAttribute('href', `ogabassey://wallet/savings/santa${expected}`);
});

it('opens the letter rather than Wallet and only passes campaign attribution', async () => {
  const params = {
    filter: 'example',
    intent: 'letter',
    utm_source: 'ogabassey',
    utm_medium: 'email',
    utm_campaign: 'santa_2026',
    utm_content: '1a_57de19bc',
    token: 'private',
  };
  const props = {
    ...makePageProps('ogabassey'),
    searchParams: Promise.resolve(params),
  };
  await renderPage(props);
  expect((await generateMetadata(props)).title).toEqual({
    absolute: 'Write my letter to Santa | Ogabassey',
  });
  expect(
    screen.getByRole('link', { name: 'Write my letter to Santa' })
  ).toHaveAttribute(
    'href',
    'ogabassey://santa?intent=letter&utm_source=ogabassey&utm_medium=email&utm_campaign=santa_2026&utm_content=1a_57de19bc'
  );
  expect(
    screen.queryByRole('link', { name: 'Open challenge in the app' })
  ).toBeNull();
  expect(screen.getByRole('link', { name: 'App Store' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Google Play' })).toBeVisible();
});
