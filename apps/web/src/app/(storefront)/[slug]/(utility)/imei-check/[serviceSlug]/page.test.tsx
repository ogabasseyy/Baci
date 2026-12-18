import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import ImeiServicePage, {
  generateMetadata,
  generateStaticParams,
} from './page';

vi.mock('@/lib/cached-data', () => ({
  getCachedMerchant: vi.fn(),
  getCachedMerchantByDomain: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const merchant = {
  business_name: 'Ogabassey',
  custom_domain: 'ogabassey.com',
  is_published: true,
  slug: 'ogabassey',
  template_id: 'ogabassey',
} as NonNullable<Awaited<ReturnType<typeof getCachedMerchant>>>;

function pageProps(serviceSlug: string, slug = 'ogabassey.com') {
  return { params: Promise.resolve({ slug, serviceSlug }) };
}

describe('IMEI service pages', () => {
  beforeEach(() => {
    vi.mocked(getCachedMerchant).mockResolvedValue(merchant);
    vi.mocked(getCachedMerchantByDomain).mockResolvedValue(merchant);
  });

  it.each([
    ['sim-lock', 'iPhone SIM Lock Check', 500],
    ['blacklist', 'Phone IMEI Blacklist Check', 700],
    ['phone-model', 'Phone Model Check by IMEI', 300],
    ['icloud', 'iCloud / Find My Check', 300],
    ['samsung', 'Samsung IMEI Check', 600],
    ['tecno-infinix-itel', 'TECNO, Infinix & itel IMEI Check', 300],
  ])('serves %s with a visible price and service markup', async (slug, title, price) => {
    const props = pageProps(slug);
    const url = `https://ogabassey.com/imei-check/${slug}`;
    const brandedTitle = `${title} | Ogabassey`;
    const metadata = await generateMetadata(props);
    expect(metadata).toMatchObject({
      title: { absolute: brandedTitle },
      alternates: { canonical: url },
      openGraph: expect.objectContaining({
        title: brandedTitle,
        siteName: 'Ogabassey',
        url,
      }),
      twitter: expect.objectContaining({
        card: 'summary_large_image',
        title: brandedTitle,
      }),
    });
    expect(metadata.twitter).not.toMatchObject({ creator: '@usebaci' });
    const { container } = render(await ImeiServicePage(props));

    expect(
      screen.getByRole('heading', { level: 1, name: title })
    ).toBeVisible();
    expect(screen.getByText(`₦${price}`)).toBeVisible();
    expect(screen.getByText(/temporarily unavailable/i)).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Open IMEI checker' })
    ).toHaveAttribute('href', `https://ogabassey.com/imei-check#${slug}`);
    const data = Array.from(
      container.querySelectorAll('script[type="application/ld+json"]'),
      (script) => JSON.parse(script.textContent ?? '')
    );
    expect(data.find((node) => node['@type'] === 'Service')).not.toHaveProperty(
      'offers'
    );
    expect(data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          '@type': 'Service',
          name: title,
          url,
        }),
        expect.objectContaining({ '@type': 'BreadcrumbList' }),
      ])
    );
  });

  it('prerenders all six services on both storefront host identifiers', () => {
    expect(generateStaticParams()).toHaveLength(12);
  });

  it('rejects unknown services and pages outside the published Ogabassey storefront', async () => {
    await expect(ImeiServicePage(pageProps('unknown'))).rejects.toThrow(
      'NEXT_NOT_FOUND'
    );
    vi.mocked(getCachedMerchant).mockResolvedValue({
      ...merchant,
      slug: 'other-store',
    });
    await expect(
      ImeiServicePage(pageProps('sim-lock', 'other-store'))
    ).rejects.toThrow('NEXT_NOT_FOUND');
    vi.mocked(getCachedMerchantByDomain).mockResolvedValue({
      ...merchant,
      is_published: false,
    });
    await expect(ImeiServicePage(pageProps('sim-lock'))).rejects.toThrow(
      'NEXT_NOT_FOUND'
    );
  });
});
