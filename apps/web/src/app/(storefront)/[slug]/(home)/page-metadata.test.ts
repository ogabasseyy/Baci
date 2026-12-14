import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_TITLE } from '@/config/ogabassey';
import {
  baseMerchant,
  generateMetadata,
  getRequestScopedMerchant,
  mockGetStorefrontNavigationCategories,
  mockResolveOgabasseyHomeHeroShell,
  resetMetadataMocks,
} from './page-metadata.test-fixture';

describe('storefront homepage metadata', () => {
  beforeEach(resetMetadataMocks);

  it('warms and awaits the OgaBassey home hero shell alongside merchant resolution on the canonical domain', async () => {
    let resolveMerchant!: (
      value: Awaited<ReturnType<typeof getRequestScopedMerchant>>
    ) => void;
    let resolveHeroShell!: (value: null) => void;
    let settled = false;

    vi.mocked(getRequestScopedMerchant).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMerchant = resolve;
        })
    );
    mockResolveOgabasseyHomeHeroShell.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveHeroShell = resolve;
        })
    );

    const metadataPromise = generateMetadata({
      params: Promise.resolve({ slug: 'ogabassey.com' }),
    }).then((result) => {
      settled = true;
      return result;
    });

    await Promise.resolve();

    expect(mockResolveOgabasseyHomeHeroShell).toHaveBeenCalledOnce();

    resolveMerchant(null);
    await Promise.resolve();
    expect(settled).toBe(false);

    resolveHeroShell(null);
    await metadataPromise;
    expect(settled).toBe(true);
  });

  it('warms the hero shell without blocking metadata on the /ogabassey path route', async () => {
    mockResolveOgabasseyHomeHeroShell.mockImplementationOnce(
      () => new Promise(() => {})
    );

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(mockResolveOgabasseyHomeHeroShell).toHaveBeenCalledOnce();
    expect(metadata.title).toEqual({ absolute: OGABASSEY_TITLE });
  });

  it('propagates Next.js framework interrupts rethrown by the hero shell lookup', async () => {
    const frameworkInterrupt = new Error('NEXT_PRERENDER_INTERRUPTED');
    mockResolveOgabasseyHomeHeroShell.mockRejectedValueOnce(frameworkInterrupt);

    await expect(
      generateMetadata({
        params: Promise.resolve({ slug: 'ogabassey.com' }),
      })
    ).rejects.toThrow('NEXT_PRERENDER_INTERRUPTED');
  });

  it('prefers authored DB site_title and site_description for Ogabassey when present', async () => {
    vi.mocked(getRequestScopedMerchant).mockResolvedValueOnce({
      ...baseMerchant,
      site_title: 'Ogabassey — Phones, Laptops & Gaming',
      site_description:
        'Shop tested iPhones, Samsung phones, laptops, and consoles with nationwide GIGL delivery.',
    } as unknown as Awaited<ReturnType<typeof getRequestScopedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(metadata.title).toEqual({
      absolute: 'Ogabassey — Phones, Laptops & Gaming',
    });
    expect(metadata.description).toBe(
      'Shop tested iPhones, Samsung phones, laptops, and consoles with nationwide GIGL delivery.'
    );
    expect(metadata.openGraph?.title).toBe(
      'Ogabassey — Phones, Laptops & Gaming'
    );
    expect(metadata.twitter?.title).toBe(
      'Ogabassey — Phones, Laptops & Gaming'
    );
  });

  it('uses site_tagline and top categories instead of generic Official Online Store fallback', async () => {
    vi.mocked(getRequestScopedMerchant).mockResolvedValueOnce({
      ...baseMerchant,
      business_name: 'Ada Tech',
      custom_domain: 'adatech.example.com',
      site_title: '',
      site_tagline: 'Phones, Laptops & Swaps',
      slug: 'ada-tech',
    } as unknown as Awaited<ReturnType<typeof getRequestScopedMerchant>>);

    const taglineMetadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ada-tech' }),
    });

    expect(taglineMetadata.title).toEqual({
      absolute: 'Ada Tech — Phones, Laptops & Swaps',
    });

    mockGetStorefrontNavigationCategories.mockResolvedValueOnce([
      { name: 'Smartphones', slug: 'smartphones' },
      { name: 'Laptops', slug: 'laptops' },
      { name: 'Gaming', slug: 'gaming' },
    ]);
    vi.mocked(getRequestScopedMerchant).mockResolvedValueOnce({
      ...baseMerchant,
      id: 'merchant-ada',
      business_name: 'Ada Tech',
      custom_domain: 'adatech.example.com',
      site_title: 'Ada Tech - Official Online Store',
      site_tagline: '',
      slug: 'ada-tech',
    } as unknown as Awaited<ReturnType<typeof getRequestScopedMerchant>>);

    const categoryMetadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ada-tech' }),
    });

    expect(categoryMetadata.title).toEqual({
      absolute: 'Ada Tech — Shop Smartphones, Laptops & Gaming',
    });
    expect(categoryMetadata.openGraph?.title).not.toContain(
      'Official Online Store'
    );
  });

  it('caps the category fallback homepage title at 60 characters when business name and category overflow', async () => {
    mockGetStorefrontNavigationCategories.mockResolvedValueOnce([
      { name: 'Refurbished Enterprise Workstations', slug: 'workstations' },
    ]);
    vi.mocked(getRequestScopedMerchant).mockResolvedValueOnce({
      ...baseMerchant,
      id: 'merchant-long',
      business_name: 'Victoria Island Premium Electronics Depot',
      custom_domain: 'viped.example.com',
      site_title: '',
      site_tagline: '',
      slug: 'viped',
    } as unknown as Awaited<ReturnType<typeof getRequestScopedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'viped' }),
    });

    expect(metadata.title).toEqual({
      absolute: 'Victoria Island Premium Electronics Depot',
    });
    expect(
      (metadata.title as { absolute: string }).absolute.length
    ).toBeLessThanOrEqual(60);
  });

  it('falls back cleanly to the brand name without ellipsis when business name and tagline exceed 60 characters', async () => {
    vi.mocked(getRequestScopedMerchant).mockResolvedValueOnce({
      ...baseMerchant,
      id: 'merchant-long-tagline',
      business_name: 'Victoria Island Premium Electronics Depot',
      custom_domain: 'viped.example.com',
      site_title: '',
      site_tagline:
        'Certified Smartphones, Workstations & Same-Day Nationwide Delivery',
      slug: 'viped',
    } as unknown as Awaited<ReturnType<typeof getRequestScopedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'viped' }),
    });

    const title = (metadata.title as { absolute: string }).absolute;
    expect(title).toBe('Victoria Island Premium Electronics Depot');
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title).not.toContain('...');
  });

  it('caps legacy authored site_title values over 60 characters cleanly at a word boundary without ellipsis', async () => {
    vi.mocked(getRequestScopedMerchant).mockResolvedValueOnce({
      ...baseMerchant,
      id: 'merchant-legacy-long-title',
      business_name: 'Ada Tech',
      custom_domain: 'adatech.example.com',
      site_title:
        'Ada Tech Lagos Flagship Electronics Phones Laptops Accessories & Repairs',
      site_tagline: '',
      slug: 'ada-tech',
    } as unknown as Awaited<ReturnType<typeof getRequestScopedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ada-tech' }),
    });

    const title = (metadata.title as { absolute: string }).absolute;
    expect(title).toBe('Ada Tech Lagos Flagship Electronics Phones Laptops');
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title).not.toContain('...');
  });

  it('falls through to Shop top categories when business name plus tagline exceeds 60 characters', async () => {
    mockGetStorefrontNavigationCategories.mockResolvedValueOnce([
      { name: 'Phones', slug: 'phones' },
      { name: 'Laptops', slug: 'laptops' },
    ]);
    vi.mocked(getRequestScopedMerchant).mockResolvedValueOnce({
      ...baseMerchant,
      id: 'merchant-long-tagline-with-cats',
      business_name: 'Ada Tech',
      custom_domain: 'adatech.example.com',
      site_title: '',
      site_tagline:
        'Certified Smartphones, Workstations & Same-Day Nationwide Delivery Across West Africa',
      slug: 'ada-tech',
    } as unknown as Awaited<ReturnType<typeof getRequestScopedMerchant>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'ada-tech' }),
    });

    const title = (metadata.title as { absolute: string }).absolute;
    expect(title).toBe('Ada Tech — Shop Phones & Laptops');
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title).not.toContain('...');
  });
});
