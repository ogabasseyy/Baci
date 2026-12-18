import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { getCachedMerchant } from '@/lib/cached-data';

vi.mock('@/components/storefront/ogabassey/pages/swap', () => ({
  OgabasseyV2Swap: () => <div>Swap UI</div>,
}));

vi.mock('@/lib/cached-data', () => ({
  getCachedMerchant: vi.fn(),
  getCachedMerchantByDomain: vi.fn(async () => null),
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
}));

const {
  default: SwapPage,
  generateMetadata,
  generateStaticParams,
} = await import('./page');

describe('SwapPage', () => {
  beforeEach(() => {
    vi.mocked(getCachedMerchant).mockReset();
    notFound.mockClear();
  });

  it('generates static params for OgaBassey static tenants so metadata prerenders into <head>', () => {
    expect(generateStaticParams()).toEqual([
      { slug: 'ogabassey.com' },
      { slug: 'ogabassey' },
    ]);
  });

  it('renders swap UI with crawler-visible preparation guidance', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      template_id: OGABASSEY_TEMPLATE_ID,
      slug: 'ogabassey',
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    const { container } = render(
      await SwapPage({
        params: Promise.resolve({ slug: 'ogabassey' }),
      })
    );

    expect(screen.getByText('Swap UI')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        name: 'How to prepare your device for swap',
      })
    ).toBeInTheDocument();
    expect(screen.getByText(/exact model, storage size/i)).toBeInTheDocument();
    expect(
      screen.getByText('What determines my final swap or trade-in value?')
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'How should I prepare my device before submitting a swap?'
      )
    ).toBeInTheDocument();
    const jsonLd = container.querySelector(
      'script[type="application/ld+json"]'
    );
    expect(jsonLd?.textContent).toContain(
      'Device Trade-In and Upgrade Valuation'
    );
    expect(jsonLd?.textContent).toContain('FAQPage');
  });

  it('uses a service-focused meta description and self-referencing canonical', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      slug: 'ogabassey',
      template_id: OGABASSEY_TEMPLATE_ID,
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(metadata.description).toContain('eligible phone, laptop');
    expect(metadata.alternates).toEqual({
      canonical: 'https://ogabassey.usebaci.com/swap',
    });
  });

  it('uses custom domain for canonical and applies consistent | BusinessName branding across title, OG, and Twitter', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      business_name: 'Ogabassey',
      slug: 'ogabassey',
      custom_domain: 'ogabassey.com',
      social_media: { twitter: '@ogabasseyy' },
      template_id: OGABASSEY_TEMPLATE_ID,
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(metadata.title).toEqual({
      absolute: 'Swap Your Device | Ogabassey',
    });
    expect(metadata.alternates).toEqual({
      canonical: 'https://ogabassey.com/swap',
    });
    expect(metadata.openGraph).toMatchObject({
      title: 'Swap Your Device | Ogabassey',
      url: 'https://ogabassey.com/swap',
      type: 'website',
      images: [
        {
          url: 'https://ogabassey.com/opengraph-image',
          alt: 'Swap Your Device | Ogabassey',
        },
      ],
    });
    expect(metadata.twitter).toMatchObject({
      card: 'summary_large_image',
      title: 'Swap Your Device | Ogabassey',
      images: ['https://ogabassey.com/opengraph-image'],
      site: '@ogabasseyy',
      creator: '@ogabasseyy',
    });
  });

  it('returns fallback metadata when store is not found or non-ogabassey', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue(null);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'missing' }),
    });

    expect(metadata).toEqual({ title: 'Store Not Found' });
  });

  it('throws notFound for non-ogabassey templates', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      template_id: 'default',
      slug: 'demo-store',
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    await expect(
      SwapPage({ params: Promise.resolve({ slug: 'demo-store' }) })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
