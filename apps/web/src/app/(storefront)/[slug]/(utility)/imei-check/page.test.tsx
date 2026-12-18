import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImeiCheckerHero } from '@/components/storefront/ogabassey/pages/imei-checker-hero';
import { getCachedMerchant } from '@/lib/cached-data';

vi.mock('@/components/storefront/ogabassey/pages/imei-checker', () => ({
  OgabasseyImeiChecker: ({ omitHero }: { omitHero?: boolean }) => (
    <div>
      {omitHero ? null : <h1>Don't Get Scammed.</h1>}
      <div>IMEI checker UI</div>
    </div>
  ),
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
  default: ImeiCheckPage,
  generateMetadata,
  generateStaticParams,
  ImeiCheckResolvedContent,
} = await import('./page');

describe('ImeiCheckPage', () => {
  beforeEach(() => {
    vi.mocked(getCachedMerchant).mockReset();
    notFound.mockClear();
  });

  it('prerenders both OgaBassey host identifiers so the IMEI hero can land in the static shell', () => {
    expect(generateStaticParams()).toEqual([
      { slug: 'ogabassey.com' },
      { slug: 'ogabassey' },
    ]);
  });

  it('paints IMEI LCP copy without awaiting params', () => {
    const then = vi.fn(() => {
      throw new Error('params read outside boundary');
    });
    const params = { then } as unknown as Promise<{ slug: string }>;
    const ui = ImeiCheckPage({ params });

    expect(ui.props.children[0].type).toBe(ImeiCheckerHero);
    expect(then).not.toHaveBeenCalled();
    expect(screen.queryByText('IMEI checker UI')).not.toBeInTheDocument();
  });
  it('renders IMEI UI with crawler-visible verification guidance', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      template_id: 'ogabassey',
      slug: 'ogabassey',
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    const { container } = render(
      await ImeiCheckResolvedContent({
        params: Promise.resolve({ slug: 'ogabassey' }),
      })
    );

    expect(screen.getByText('IMEI checker UI')).toBeInTheDocument();
    const jsonLd = container.querySelector(
      'script[type="application/ld+json"]'
    );
    expect(jsonLd?.textContent).toContain('WebApplication');
    expect(jsonLd?.textContent).toContain('FAQPage');
    expect(
      screen.getByRole('link', { name: 'iPhone SIM Lock Check' })
    ).toHaveAttribute(
      'href',
      'https://ogabassey.usebaci.com/imei-check/sim-lock'
    );
    expect(
      screen.getByRole('heading', {
        name: 'What to confirm before running an IMEI check',
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/network status, carrier locks/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText('How do I find my phone IMEI number before checking?')
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'What should I verify with an IMEI check before paying for a phone?'
      )
    ).toBeInTheDocument();
    expect(screen.getByText(/Review the available report/)).toBeInTheDocument();
  });

  it('omits in-content IMEI copy because the page already committed the LCP hero', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      template_id: 'ogabassey',
      slug: 'other-ogabassey-store',
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    render(
      await ImeiCheckResolvedContent({
        params: Promise.resolve({ slug: 'other-ogabassey-store' }),
      })
    );

    expect(
      screen.queryByRole('heading', { name: /Don't Get Scammed/i })
    ).not.toBeInTheDocument();
    expect(screen.getByText('IMEI checker UI')).toBeInTheDocument();
  });

  it('uses a verification-focused meta description and self-referencing canonical', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      slug: 'ogabassey',
      template_id: 'ogabassey',
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(metadata.description).toContain('device identity');
    expect(metadata.alternates).toEqual({
      canonical: 'https://ogabassey.usebaci.com/imei-check',
    });
  });

  it('uses an absolute merchant-branded title so the platform suffix cannot leak onto the storefront', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      business_name: 'Ogabassey',
      slug: 'ogabassey',
      template_id: 'ogabassey',
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(metadata.title).toEqual({
      absolute: 'Phone IMEI Check & Verification | Ogabassey',
    });
  });

  it('uses custom domain for canonical when available', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValue({
      business_name: 'Ogabassey',
      slug: 'ogabassey',
      custom_domain: 'ogabassey.com',
      social_media: { twitter: '@ogabasseyy' },
      template_id: 'ogabassey',
    } as unknown as Awaited<ReturnType<typeof getCachedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(metadata.alternates).toEqual({
      canonical: 'https://ogabassey.com/imei-check',
    });
    expect(metadata.openGraph).toMatchObject({
      title: 'Phone IMEI Check & Verification | Ogabassey',
      url: 'https://ogabassey.com/imei-check',
      type: 'website',
      images: [
        {
          url: 'https://ogabassey.com/opengraph-image',
          alt: 'Phone IMEI Check & Verification | Ogabassey',
        },
      ],
    });
    expect(metadata.twitter).toMatchObject({
      card: 'summary_large_image',
      title: 'Phone IMEI Check & Verification | Ogabassey',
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
      ImeiCheckResolvedContent({
        params: Promise.resolve({ slug: 'demo-store' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('keeps the IMEI checker UI off the route module graph', () => {
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'page.tsx'),
      'utf8'
    );

    expect(source).toContain("await import('./imei-check-page-content')");
    expect(source).not.toMatch(
      /import\s+\{[^}]*ImeiCheckPageContent[^}]*\}\s+from\s+['"]\.\/imei-check-page-content['"]/
    );
  });
});
