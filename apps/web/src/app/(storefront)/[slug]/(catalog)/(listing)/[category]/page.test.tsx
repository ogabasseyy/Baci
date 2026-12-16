import './page.test-support';
import { render, screen } from '@testing-library/react';
import { Fragment, Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CATEGORY_HUB_DEFAULTS } from '@/config/category-hub-defaults';
import {
  getCachedCategoryPageData,
  getCachedCategoryPageGraphicsOptions,
  getCachedCategoryPageGraphicsOptionsStrict,
  getCachedMerchant,
  getCachedMerchantByDomain,
  getMerchantByIdentifier,
} from '@/lib/cached-data';
import type { CategoryHubModel } from '@/lib/storefront-category/category-hub-types';
import { headphoneProducts, smartphoneHubProducts } from './page.test-fixtures';
import {
  categoryHubSectionsSpy,
  categoryPageData,
  categoryPageSpy,
  defaultCategoryPageImplementation,
  merchant,
  mockBuildRequestScopedStoreUrl,
  mockBuildStoreUrl,
  mockCategoryPageContent,
  mockCategoryPageDeferredCompareLinks,
  mockConnection,
  mockGenerateBreadcrumbSchema,
  mockGenerateCollectionPageSchema,
  mockGenerateFAQSchema,
  mockGetCachedProductSemanticInventory,
  mockGetPublishedClusterPosts,
  mockHeaders,
  NORMALIZED_PLACEHOLDER_IMAGE,
  notFound,
} from './page.test-support';

const { default: CategoryPageRoute, generateMetadata } = await import('./page');
const actualCategoryPageContentModule = await vi.importActual<
  typeof import('./category-page-content')
>('./category-page-content');

function getLastHubContent() {
  const lastHubCall = categoryHubSectionsSpy.mock.calls.at(-1)?.[0] as
    | { hub?: CategoryHubModel }
    | undefined;
  if (lastHubCall?.hub) {
    return lastHubCall.hub;
  }
  const lastCall = categoryPageSpy.mock.calls.at(-1)?.[0] as
    | { hubContent?: CategoryHubModel }
    | undefined;
  return lastCall?.hubContent;
}

function getLastCategoryPageProps() {
  return categoryPageSpy.mock.calls.at(-1)?.[0] as
    | {
        products?: Array<{ condition?: string }>;
        hubContent?: CategoryHubModel;
      }
    | undefined;
}

describe('category page route', () => {
  beforeEach(() => {
    vi.mocked(getCachedMerchant).mockReset();
    vi.mocked(getCachedMerchantByDomain).mockReset();
    vi.mocked(getMerchantByIdentifier).mockReset();
    vi.mocked(getCachedCategoryPageData).mockReset();
    vi.mocked(getCachedCategoryPageGraphicsOptions).mockReset();
    vi.mocked(getCachedCategoryPageGraphicsOptionsStrict).mockReset();
    categoryPageSpy.mockClear();
    categoryPageSpy.mockImplementation(defaultCategoryPageImplementation);
    categoryHubSectionsSpy.mockClear();
    notFound.mockClear();
    mockGenerateBreadcrumbSchema.mockClear();
    mockGenerateCollectionPageSchema.mockClear();
    mockGenerateFAQSchema.mockClear();
    mockGetPublishedClusterPosts.mockReset();
    mockGetCachedProductSemanticInventory.mockReset();
    mockCategoryPageDeferredCompareLinks.mockReset();
    mockConnection.mockReset();
    mockCategoryPageContent.mockReset();
    mockCategoryPageContent.mockImplementation(() => (
      <div>Category page content</div>
    ));

    vi.mocked(getCachedMerchant).mockResolvedValue(
      merchant as unknown as Awaited<ReturnType<typeof getCachedMerchant>>
    );
    vi.mocked(getMerchantByIdentifier).mockResolvedValue(
      merchant as unknown as Awaited<ReturnType<typeof getMerchantByIdentifier>>
    );
    mockHeaders.mockReset();
    mockHeaders.mockResolvedValue(new Headers());
    mockBuildStoreUrl.mockReset();
    mockBuildStoreUrl.mockImplementation(
      (mockMerchant: { slug: string; custom_domain?: string | null }) =>
        mockMerchant.custom_domain
          ? `https://${mockMerchant.custom_domain}`
          : `https://${mockMerchant.slug}.usebaci.com`
    );
    mockBuildRequestScopedStoreUrl.mockReset();
    mockBuildRequestScopedStoreUrl.mockImplementation(
      (mockMerchant: { slug: string; custom_domain?: string | null }) =>
        mockMerchant.custom_domain
          ? `https://${mockMerchant.custom_domain}`
          : `https://${mockMerchant.slug}.usebaci.com`
    );
    vi.mocked(getCachedCategoryPageData).mockResolvedValue(
      categoryPageData as unknown as Awaited<
        ReturnType<typeof getCachedCategoryPageData>
      >
    );
    vi.mocked(getCachedCategoryPageGraphicsOptions).mockResolvedValue([]);
    vi.mocked(getCachedCategoryPageGraphicsOptionsStrict).mockResolvedValue([]);
    mockGetPublishedClusterPosts.mockResolvedValue([
      {
        slug: 'best-phones-in-nigeria',
        title: 'Best Phones in Nigeria',
        excerpt: 'Budget and flagship picks.',
        category: 'Smartphones',
        tags: ['smartphones', 'budget'],
        keywords: ['android'],
        featured_image_url: null,
        published_at: '2026-04-10T09:00:00.000Z',
        reading_time_minutes: 6,
      },
    ]);
    mockGetCachedProductSemanticInventory.mockImplementation(
      (_merchantId: string, categorySlug: string) =>
        categorySlug === 'smartphones' ? smartphoneHubProducts : []
    );
  });

  it('keeps the route shell stable and shows the catalog skeleton while category content is suspended', () => {
    mockCategoryPageContent.mockImplementation(() => {
      throw new Promise(() => {
        // Keep the category page content suspended behind the page fallback.
      });
    });

    const ui = CategoryPageRoute({
      params: Promise.resolve({
        slug: 'test-store',
        category: 'smartphones',
      }),
      searchParams: Promise.resolve({}),
    });

    render(
      <Suspense fallback={<div>Route loader fallback</div>}>{ui}</Suspense>
    );

    expect(
      screen.getByRole('status', { name: 'Loading product listing' })
    ).toBeInTheDocument();
    expect(screen.queryByText('Route loader fallback')).not.toBeInTheDocument();
    expect(screen.queryByText('Category page content')).not.toBeInTheDocument();
    expect(mockConnection).not.toHaveBeenCalled();
  });

  it('renders category listings without calling connection()', async () => {
    const ui = CategoryPageRoute({
      params: Promise.resolve({
        slug: 'test-store',
        category: 'smartphones',
      }),
      searchParams: Promise.resolve({}),
    }) as {
      type: unknown;
      props: {
        children: [
          { type: unknown; props: { params: unknown } },
          { type: unknown; props: { params: unknown } },
          { type: unknown },
          {
            type: unknown;
            props: {
              children: {
                type: (props: unknown) => Promise<React.ReactElement>;
                props: unknown;
              };
            };
          },
        ];
      };
    };

    expect(ui.type).toBe(Fragment);
    const [
      preloadElement,
      committedHeroElement,
      markerSuspenseElement,
      suspenseElement,
    ] = ui.props.children;
    expect(preloadElement.props).toHaveProperty('params');
    expect(committedHeroElement.props).toHaveProperty('params');
    expect(markerSuspenseElement.type).toBe(Suspense);
    expect(suspenseElement.type).toBe(Suspense);

    const runtimeElement = suspenseElement.props.children;
    render(await runtimeElement.type(runtimeElement.props));

    expect(screen.getByText('Category page content')).toBeInTheDocument();
    expect(mockConnection).not.toHaveBeenCalled();
  });

  it('hides the in-content hero only for unfiltered page-1 static Ogabassey listings', async () => {
    vi.mocked(getMerchantByIdentifier).mockResolvedValueOnce({
      ...merchant,
      slug: 'ogabassey',
      custom_domain: 'ogabassey.com',
    } as unknown as Awaited<ReturnType<typeof getMerchantByIdentifier>>);

    const unfilteredUi =
      await actualCategoryPageContentModule.CategoryPageContent({
        emitStaticQuerySeoTags: true,
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'smartphones',
        }),
        searchParams: Promise.resolve({}),
      });
    render(unfilteredUi);

    expect(categoryPageSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        hasExternalHubSections: true,
        hideCommittedHero: true,
      })
    );

    vi.mocked(getMerchantByIdentifier).mockResolvedValueOnce({
      ...merchant,
      slug: 'ogabassey',
      custom_domain: 'ogabassey.com',
    } as unknown as Awaited<ReturnType<typeof getMerchantByIdentifier>>);

    const paginatedUi =
      await actualCategoryPageContentModule.CategoryPageContent({
        emitStaticQuerySeoTags: true,
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'smartphones',
        }),
        searchParams: Promise.resolve({ page: '2' }),
      });
    render(paginatedUi);

    expect(categoryPageSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        hasExternalHubSections: true,
        hideCommittedHero: false,
      })
    );
  });

  it('renders curated smartphone hub content when merchant-authored SEO is absent', async () => {
    const ui = await actualCategoryPageContentModule.CategoryPageContent({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    render(ui);

    expect(await screen.findByText('Current page: 1')).toBeInTheDocument();
    expect(
      screen.getByText(
        `Hub heading: ${CATEGORY_HUB_DEFAULTS.smartphones.intro.heading}`
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText('Best for: Best for Photography')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Best for: Best for Battery Life')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Best for: Best Budget Phones')
    ).toBeInTheDocument();
    expect(screen.getByText('Brand: Apple')).toBeInTheDocument();
    expect(screen.getByText('Brand: Samsung')).toBeInTheDocument();
    expect(screen.getByText('Brand: Tecno')).toBeInTheDocument();
    expect(
      screen.getByText('Price band: Best Smartphones Under ₦500,000')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Price band: Best Smartphones Under ₦1,000,000')
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Compare link: View all smartphones comparisons')
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('Compare link: Alpha Phone vs Beta Phone')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Compare link: Apple vs Samsung')
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `FAQ: ${CATEGORY_HUB_DEFAULTS.smartphones.faqItems[0].question}`
      )
    ).toBeInTheDocument();
    expect(
      screen.getAllByText('Brand compare: Compare Apple vs Samsung')
    ).toHaveLength(2);
    expect(
      screen.queryByText('CommercialSupportLinks footer')
    ).not.toBeInTheDocument();
    expect(mockCategoryPageDeferredCompareLinks).toHaveBeenCalledWith(
      expect.objectContaining({ categorySlug: 'smartphones' })
    );
    expect(mockGetCachedProductSemanticInventory).not.toHaveBeenCalled();
  });

  it('prefers merchant-authored intro and faq over curated smartphone defaults', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      ...categoryPageData,
      category: {
        ...categoryPageData.category,
        seo_heading: 'Shop curated smartphones for creators',
        seo_description: 'Merchant-authored smartphone intro copy.',
        seo_features: ['Merchant-backed warranty', 'Fast creator delivery'],
        seo_faq: [
          {
            question: 'Do these phones support eSIM?',
            answer: 'Selected models support eSIM.',
          },
        ],
      },
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    const ui = await actualCategoryPageContentModule.CategoryPageContent({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    render(ui);

    expect(
      await screen.findByText(
        'Hub heading: Shop curated smartphones for creators'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText('FAQ: Do these phones support eSIM?')
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        `FAQ: ${CATEGORY_HUB_DEFAULTS.smartphones.faqItems[0].question}`
      )
    ).not.toBeInTheDocument();
    expect(getLastHubContent()?.trustFeatures).toEqual([
      'Merchant-backed warranty',
      'Fast creator delivery',
    ]);
    expect(
      screen.getByText('Best for: Best for Photography')
    ).toBeInTheDocument();
  });

  it('keeps collection intro and faq while omitting hub cards and compare support', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      ...categoryPageData,
      isCollection: true,
      name: 'Refurbished Smartphones',
      seo: {
        heading: 'Certified refurbished smartphones in Lagos',
        description: 'Collection intro managed by the merchant.',
        features: ['Collection warranty', 'Tested before dispatch'],
        faqs: [
          {
            question: 'Are refurbished phones tested?',
            answer: 'Yes, before dispatch.',
          },
        ],
      },
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    const ui = await actualCategoryPageContentModule.CategoryPageContent({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    render(ui);

    expect(
      await screen.findByText(
        'Hub heading: Certified refurbished smartphones in Lagos'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText('FAQ: Are refurbished phones tested?')
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Best for: Best for Photography')
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Brand: Apple')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Price band: Best Smartphones Under ₦500,000')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Compare link: Apple vs Samsung')
    ).not.toBeInTheDocument();
    expect(getLastHubContent()?.trustFeatures).toEqual([
      'Collection warranty',
      'Tested before dispatch',
    ]);
    expect(
      screen.queryByText('CommercialSupportLinks footer')
    ).not.toBeInTheDocument();
  });

  it('renders non-priority category intro, features, and faq without hub cards', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValue({
      ...categoryPageData,
      category: {
        ...categoryPageData.category,
        name: 'Headphones',
        slug: 'headphones',
        seo_heading: 'Buy headphones with clear fit guidance',
        seo_description: 'Merchant-authored copy for headphones.',
        seo_features: ['Noise-cancelling picks', 'Fast delivery'],
        seo_faq: [
          {
            question: 'Which headphones are best for calls?',
            answer: 'Focus on mic quality and comfort.',
          },
        ],
      },
      products: headphoneProducts,
      fallbackName: 'Headphones',
      fallbackDescription: 'Shop headphones',
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    const ui = await actualCategoryPageContentModule.CategoryPageContent({
      params: Promise.resolve({ slug: 'test-store', category: 'headphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    render(ui);

    expect(
      await screen.findByText(
        'Hub heading: Buy headphones with clear fit guidance'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText('FAQ: Which headphones are best for calls?')
    ).toBeInTheDocument();
    expect(getLastHubContent()?.trustFeatures).toEqual([
      'Noise-cancelling picks',
      'Fast delivery',
    ]);
    expect(
      screen.queryByText('Best for: Best for Photography')
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Brand: Apple')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Price band: Best Smartphones Under ₦500,000')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Compare link: Apple vs Samsung')
    ).not.toBeInTheDocument();
  });

  it('uses the canonical storefront host for category hub links without reading headers', async () => {
    const ui = await actualCategoryPageContentModule.CategoryPageContent({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    render(ui);

    const hubContent = getLastHubContent();

    expect(hubContent?.bestForCards[0]?.href).toContain(
      'https://test-store.usebaci.com/'
    );
    expect(hubContent?.brandCards[0]?.href).toContain(
      'https://test-store.usebaci.com/'
    );
    expect(hubContent?.priceBandCards[0]?.href).toContain(
      'https://test-store.usebaci.com/'
    );
    expect(hubContent?.comparisonLinks[0]?.href).toContain(
      'https://test-store.usebaci.com/'
    );
    expect(hubContent?.guideLinks[0]?.href).toContain(
      'https://test-store.usebaci.com/'
    );
  });

  it('uses hub intro copy for metadata title and descriptions', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    expect(metadata.title).toEqual({
      absolute: expect.stringContaining('Smartphones'),
    });
    const title = (metadata.title as { absolute: string }).absolute;
    expect(title).toContain('Ogabassey');
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title).not.toContain('| Ogabassey | Ogabassey');
    expect(metadata.description).toBe(
      CATEGORY_HUB_DEFAULTS.smartphones.intro.description
    );
    expect(metadata.openGraph?.description).toBe(
      CATEGORY_HUB_DEFAULTS.smartphones.intro.description
    );
    expect(metadata.twitter?.description).toBe(
      CATEGORY_HUB_DEFAULTS.smartphones.intro.description
    );
  });

  it('uses page-specific category metadata for paginated listings', async () => {
    const firstPageMetadata = await generateMetadata({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });
    const secondPageMetadata = await generateMetadata({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '2' }),
    });

    expect(firstPageMetadata.alternates?.canonical).toBe(
      'https://test-store.usebaci.com/smartphones'
    );
    expect(secondPageMetadata.alternates?.canonical).toBe(
      'https://test-store.usebaci.com/smartphones?page=2'
    );
    expect(secondPageMetadata.title).toEqual({
      absolute: expect.stringContaining('Smartphones'),
    });
    const secondPageTitle = (secondPageMetadata.title as { absolute: string })
      .absolute;
    expect(secondPageTitle).toContain('Page 2');
    expect(secondPageTitle).toContain('Ogabassey');
    expect(secondPageTitle.length).toBeLessThanOrEqual(60);
    expect(secondPageTitle).not.toContain('| Ogabassey | Ogabassey');
    expect(secondPageMetadata.description).toContain('Page 2 of');
    expect(secondPageMetadata.openGraph?.description).toContain('Page 2 of');
    expect(secondPageMetadata.twitter?.description).toContain('Page 2 of');
    expect(secondPageMetadata.openGraph?.url).toBe(
      'https://test-store.usebaci.com/smartphones?page=2'
    );
    expect(secondPageMetadata.openGraph?.images).toEqual([
      {
        url: 'https://cdn.example.com/product-21.png',
        alt: 'Smartphones',
      },
    ]);
    expect(secondPageMetadata.twitter?.images).toEqual([
      'https://cdn.example.com/product-21.png',
    ]);
  });

  it('calls notFound() for a repeatedly percent-encoded slug before any cached lookup runs', async () => {
    let overEncodedSlug = 'x y';
    for (let index = 0; index < 10; index += 1) {
      overEncodedSlug = encodeURIComponent(overEncodedSlug);
    }

    await expect(
      generateMetadata({
        params: Promise.resolve({
          slug: overEncodedSlug,
          category: 'smartphones',
        }),
        searchParams: Promise.resolve({ page: '1' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(notFound).toHaveBeenCalledOnce();
    expect(getCachedMerchant).not.toHaveBeenCalled();
    expect(getCachedMerchantByDomain).not.toHaveBeenCalled();
    expect(getCachedCategoryPageData).not.toHaveBeenCalled();
  });

  it('calls notFound() for an over-long category slug before any cached lookup runs', async () => {
    await expect(
      generateMetadata({
        params: Promise.resolve({
          slug: 'test-store',
          category: 'a'.repeat(4000),
        }),
        searchParams: Promise.resolve({ page: '1' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(notFound).toHaveBeenCalledOnce();
    expect(getCachedMerchant).not.toHaveBeenCalled();
    expect(getCachedCategoryPageData).not.toHaveBeenCalled();
  });

  it('still resolves metadata for a valid short slug through the cached lookups', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    expect(metadata.title).not.toBe('Category not found');
    expect(getCachedMerchant).toHaveBeenCalledWith('test-store');
    expect(getCachedCategoryPageData).toHaveBeenCalledWith(
      'merchant-1',
      'smartphones',
      'test-store',
      0,
      20
    );
  });

  it('calls notFound() for inactive category slugs to return true HTTP 404', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      isCollection: false,
      category: null,
      products: [],
      fallbackName: 'Inactive Category',
      fallbackDescription: 'Inactive category',
      isInactiveCategory: true,
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    await expect(
      generateMetadata({
        params: Promise.resolve({
          slug: 'test-store',
          category: 'inactive-category',
        }),
        searchParams: Promise.resolve({ page: '1' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(notFound).toHaveBeenCalledOnce();
  });

  it('calls notFound() for unknown category slugs with no products to return true HTTP 404', async () => {
    // Unknown/typo slug: not a collection, no resolved category row, and the
    // legacy fuzzy fallback matched nothing. Return a true HTTP 404 instead
    // of a 200 soft-404 shell.
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      isCollection: false,
      category: null,
      products: [],
      fallbackName: 'Totally Made Up',
      fallbackDescription: 'Totally made up',
      isInactiveCategory: false,
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    await expect(
      generateMetadata({
        params: Promise.resolve({
          slug: 'test-store',
          category: 'totally-made-up-slug',
        }),
        searchParams: Promise.resolve({ page: '1' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(notFound).toHaveBeenCalledOnce();
  });

  it('calls notFound() in generateMetadata before Suspense on static OgaBassey PPR routes for inactive and unknown categories', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      isCollection: false,
      category: null,
      products: [],
      fallbackName: 'Inactive Category',
      fallbackDescription: 'Inactive category',
      isInactiveCategory: true,
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    await expect(
      generateMetadata({
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'inactive-category',
        }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      isCollection: false,
      category: null,
      products: [],
      fallbackName: 'Totally Made Up',
      fallbackDescription: 'Totally made up',
      isInactiveCategory: false,
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    await expect(
      generateMetadata({
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'totally-made-up-slug',
        }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(notFound).toHaveBeenCalledTimes(2);
  });

  it('does not notFound a real category that has products', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      isCollection: false,
      category: { id: 'cat-1', name: 'Smartphones', slug: 'smartphones' },
      products: [{ id: 'p1', name: 'Phone', slug: 'phone', price: 1000 }],
      fallbackName: 'Smartphones',
      fallbackDescription: 'Smartphones',
      isInactiveCategory: false,
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    expect(metadata.title).toBeTruthy();
    expect(notFound).not.toHaveBeenCalled();
  });

  it('does not notFound an empty result caused by a transient products-query error (fail open)', async () => {
    // Same empty shape as an unknown slug, but the products fallback query
    // FAILED — must not be mistaken for a genuine doorway and noindex'd.
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      isCollection: false,
      category: null,
      products: [],
      fallbackName: 'Maybe Real',
      fallbackDescription: 'Maybe real',
      isInactiveCategory: false,
      productIdsQueryFailed: true,
      productsQueryFailed: true,
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'test-store', category: 'maybe-real' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    expect(metadata.title).toBeTruthy();
    expect(notFound).not.toHaveBeenCalled();
  });

  it('does not notFound an empty result caused by a transient category-lookup error (fail open)', async () => {
    // The category `.single()` lookup itself failed transiently (not a normal
    // "no rows") — we cannot prove the slug is a doorway, so fail open.
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      isCollection: false,
      category: null,
      products: [],
      fallbackName: 'Maybe Real',
      fallbackDescription: 'Maybe real',
      isInactiveCategory: false,
      categoryQueryFailed: true,
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'test-store', category: 'maybe-real' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    expect(metadata.title).toBeTruthy();
    expect(notFound).not.toHaveBeenCalled();
  });

  it('calls notFound() for known out-of-range pages on dynamic tenants even when category lookup fails open', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      ...categoryPageData,
      categoryQueryFailed: true,
      productIdsQueryFailed: false,
      products: smartphoneHubProducts.slice(0, 20),
      productSlots: smartphoneHubProducts.slice(0, 20),
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    await expect(
      generateMetadata({
        params: Promise.resolve({
          slug: 'test-store',
          category: 'smartphones',
        }),
        searchParams: Promise.resolve({ page: '2' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(getCachedCategoryPageData).toHaveBeenCalledWith(
      'merchant-1',
      'smartphones',
      'test-store',
      20,
      20
    );
    expect(notFound).toHaveBeenCalledOnce();
  });

  it('drops focused storefront filters from category canonical metadata until listing results are filtered', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ brand: 'Apple', page: '2' }),
    });

    expect(metadata.alternates?.canonical).toBe(
      'https://test-store.usebaci.com/smartphones?page=2'
    );
    expect(metadata.openGraph?.url).toBe(
      'https://test-store.usebaci.com/smartphones?page=2'
    );
    expect(metadata.robots).toMatchObject({
      index: false,
      follow: true,
    });
  });

  it('preserves the page marker when long category titles are truncated', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      ...categoryPageData,
      category: {
        ...categoryPageData.category,
        seo_heading:
          'Shop ultra-premium smartphones with exceptional cameras, long battery life, and creator-grade storage in Lagos',
      },
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '2' }),
    });

    expect(metadata.title).toEqual({
      absolute: expect.stringContaining('Page 2'),
    });
    const title = (metadata.title as { absolute: string }).absolute;
    expect(title).toContain('Ogabassey');
    expect(title.length).toBeLessThanOrEqual(60);
  });

  it('calls notFound() for out-of-range metadata pages on dynamic tenants', async () => {
    await expect(
      generateMetadata({
        params: Promise.resolve({
          slug: 'test-store',
          category: 'smartphones',
        }),
        searchParams: Promise.resolve({ page: '3' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(notFound).toHaveBeenCalledOnce();
  });

  it('fails open but noindexes out-of-range metadata pages when product ID pagination is unknown', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      isCollection: false,
      category: { id: 'cat-1', name: 'Smartphones', slug: 'smartphones' },
      products: [],
      fallbackName: 'Smartphones',
      fallbackDescription: 'Smartphones',
      isInactiveCategory: false,
      productIdsQueryFailed: true,
      productsQueryFailed: true,
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({
        slug: 'test-store',
        category: 'smartphones',
      }),
      searchParams: Promise.resolve({ page: '3' }),
    });

    expect(metadata.title).not.toBe('Category page not found');
    expect(metadata.robots).toMatchObject({ index: false, follow: true });
    expect(metadata.alternates).not.toBeNull();
    expect(notFound).not.toHaveBeenCalled();
  });

  it('uses hub faq items for FAQ JSON-LD', async () => {
    const ui = await actualCategoryPageContentModule.CategoryPageContent({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    render(ui);

    expect(mockGenerateFAQSchema).toHaveBeenCalledWith(
      CATEGORY_HUB_DEFAULTS.smartphones.faqItems
    );
  });

  it('passes normalized category products into collection schema generation', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      ...categoryPageData,
      products: [
        {
          ...smartphoneHubProducts[0],
          image: '',
          images: ['https://cdn.example.com/normalized-phone.png'],
          category: null,
          category_slug: 'smartphones',
        },
      ],
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    await actualCategoryPageContentModule.CategoryPageContent({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    expect(mockGenerateCollectionPageSchema).toHaveBeenCalledWith(
      expect.objectContaining({
        products: [
          expect.objectContaining({
            image: 'https://cdn.example.com/normalized-phone.png',
            category_slug: 'smartphones',
            price: 420000,
          }),
        ],
      })
    );
  });

  it('preserves refurbished condition in category page products', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      ...categoryPageData,
      products: [
        {
          ...smartphoneHubProducts[0],
          condition: 'refurbished',
        },
      ],
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    const ui = await actualCategoryPageContentModule.CategoryPageContent({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    render(ui);

    expect(getLastCategoryPageProps()?.products?.[0]?.condition).toBe(
      'refurbished'
    );
  });

  it('calls notFound() for out-of-range category pages on dynamic tenants', async () => {
    await expect(
      actualCategoryPageContentModule.CategoryPageContent({
        emitStaticQuerySeoTags: true,
        params: Promise.resolve({
          slug: 'test-store',
          category: 'smartphones',
        }),
        searchParams: Promise.resolve({ page: '3' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(notFound).toHaveBeenCalledOnce();
  });

  it('keeps stable noindex soft-not-found content for out-of-range pages on static OgaBassey PPR routes', async () => {
    render(
      await actualCategoryPageContentModule.CategoryPageContent({
        emitStaticQuerySeoTags: true,
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'smartphones',
        }),
        searchParams: Promise.resolve({ page: '3' }),
      })
    );

    expect(
      screen.getByRole('heading', { name: 'Category page not found' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Continue shopping' })
    ).toHaveAttribute('href', '/');
  });

  it('keeps hoisted noindex soft-not-found UI if a pre-flushed static OgaBassey PPR shell encounters an inactive category inside Suspense', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      isCollection: false,
      category: null,
      products: [],
      fallbackName: 'Inactive Category',
      fallbackDescription: 'Inactive category',
      isInactiveCategory: true,
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    render(
      await actualCategoryPageContentModule.CategoryPageContent({
        emitStaticQuerySeoTags: true,
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'inactive-category',
        }),
        searchParams: Promise.resolve({ page: '1' }),
      })
    );

    expect(
      screen.getByRole('heading', { name: 'Category page not found' })
    ).toBeInTheDocument();
    expect(notFound).not.toHaveBeenCalled();
    expect(notFound).not.toHaveBeenCalled();
  });

  it('falls back to the normalized placeholder image when the category page has no product media', async () => {
    vi.mocked(getCachedCategoryPageData).mockResolvedValueOnce({
      ...categoryPageData,
      products: [
        {
          ...smartphoneHubProducts[0],
          image: '',
          images: [],
        },
      ],
    } as unknown as Awaited<ReturnType<typeof getCachedCategoryPageData>>);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'test-store', category: 'smartphones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    expect(metadata.openGraph?.images).toEqual([
      {
        url: `https://test-store.usebaci.com${NORMALIZED_PLACEHOLDER_IMAGE}`,
        alt: 'Smartphones',
      },
    ]);
    expect(metadata.twitter?.images).toEqual([
      `https://test-store.usebaci.com${NORMALIZED_PLACEHOLDER_IMAGE}`,
    ]);
  });
});
