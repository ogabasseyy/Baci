import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { getCachedMerchant } from '@/lib/cached-data';

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => ({
    get: () => null,
  })),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch: _prefetch,
    ...props
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/lib/cached-data', () => ({
  getCachedMerchant: vi.fn(),
  getCachedMerchantByDomain: vi.fn(async () => null),
}));

vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn(async () => null),
}));

vi.mock('@/lib/validation', () => ({
  isDomainIdentifier: vi.fn(() => false),
  isValidMerchantIdentifier: vi.fn(() => true),
}));

const notFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

vi.mock('next/navigation', () => ({
  notFound: () => notFound(),
  redirect: vi.fn(),
}));

interface DelegatedCategoryProps {
  params: Promise<{ slug: string; category: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const mockCategoryPageRoute = vi.fn((_props: DelegatedCategoryProps) => (
  <div data-testid="category-business-fallback" />
));
const mockGenerateCategoryMetadata = vi.fn(
  async (_props: DelegatedCategoryProps) => ({
    title: 'Business Category',
  })
);

vi.mock('../../(catalog)/(listing)/[category]/page', () => ({
  default: (props: DelegatedCategoryProps) => mockCategoryPageRoute(props),
  generateMetadata: (props: DelegatedCategoryProps) =>
    mockGenerateCategoryMetadata(props),
}));

const {
  default: BusinessPage,
  generateMetadata,
  generateStaticParams,
} = await import('./page');

describe('BusinessPage', () => {
  beforeEach(() => {
    vi.mocked(getCachedMerchant).mockReset();
    notFound.mockClear();
    mockCategoryPageRoute.mockClear();
    mockGenerateCategoryMetadata.mockClear();
  });

  it('prerenders Ogabassey static params', () => {
    expect(generateStaticParams()).toEqual([
      { slug: 'ogabassey.com' },
      { slug: 'ogabassey' },
    ]);
  });

  it('renders corporate buyback content with Service and FAQPage JSON-LD', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      business_address: '2 Olaide Tomori Street, Ikeja, Lagos',
      business_name: 'Ogabassey',
      country: 'NG',
      custom_domain: 'ogabassey.com',
      is_published: true,
      slug: 'ogabassey',
      support_email: 'support@ogabassey.com',
      support_phone: '+2348146978921',
      template_id: OGABASSEY_TEMPLATE_ID,
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    const { container } = render(
      await BusinessPage({
        params: Promise.resolve({ slug: 'ogabassey' }),
      })
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /corporate device buyback & fleet repair/i,
      })
    ).toBeInTheDocument();
    const jsonLd = container.querySelector(
      'script[type="application/ld+json"]'
    );
    expect(jsonLd?.textContent).toContain('Corporate IT Device Buyback');
    expect(jsonLd?.textContent).toContain('FAQPage');
  });

  it('builds self-referencing canonical and branded metadata', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      business_name: 'Ogabassey',
      custom_domain: 'ogabassey.com',
      slug: 'ogabassey',
      template_id: OGABASSEY_TEMPLATE_ID,
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(metadata.title).toEqual({
      absolute: 'Corporate Device Buyback & Fleet Repair | Ogabassey',
    });
    expect(metadata.alternates).toEqual({
      canonical: 'https://ogabassey.com/business',
    });
  });

  it('delegates to the category listing and metadata for non-Ogabassey templates', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      slug: 'demo-store',
      template_id: 'default',
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    render(
      await BusinessPage({
        params: Promise.resolve({ slug: 'demo-store' }),
        searchParams: Promise.resolve({ page: '2' }),
      })
    );

    expect(
      screen.getByTestId('category-business-fallback')
    ).toBeInTheDocument();
    expect(mockCategoryPageRoute).toHaveBeenCalledTimes(1);
    const pageCall = mockCategoryPageRoute.mock.calls[0]?.[0];
    expect(pageCall).toBeDefined();
    await expect(pageCall.params).resolves.toEqual({
      slug: 'demo-store',
      category: 'business',
    });
    await expect(pageCall.searchParams).resolves.toEqual({ page: '2' });

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'demo-store' }),
      searchParams: Promise.resolve({ sort: 'price' }),
    });
    expect(metadata).toEqual({ title: 'Business Category' });
    expect(mockGenerateCategoryMetadata).toHaveBeenCalledTimes(1);
    const metaCall = mockGenerateCategoryMetadata.mock.calls[0]?.[0];
    expect(metaCall).toBeDefined();
    await expect(metaCall.params).resolves.toEqual({
      slug: 'demo-store',
      category: 'business',
    });
    await expect(metaCall.searchParams).resolves.toEqual({ sort: 'price' });
  });

  it('throws notFound when no merchant resolves', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue(null);

    await expect(
      BusinessPage({ params: Promise.resolve({ slug: 'missing-store' }) })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
