import './page.test-support';
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCachedCategoryPageData,
  getCachedCategoryPageGraphicsOptionsStrict,
  getMerchantByIdentifier,
} from '@/lib/cached-data';
import {
  categoryHubSectionsSpy,
  categoryPageData,
  categoryPageSpy,
  defaultCategoryPageImplementation,
  merchant,
  mockBuildRequestScopedStoreUrl,
  mockBuildStoreUrl,
  mockGetCachedProductSemanticInventory,
  mockGetPublishedClusterPosts,
  mockHeaders,
} from './page.test-support';

const actualCategoryPageContentModule = await vi.importActual<
  typeof import('./category-page-content')
>('./category-page-content');

describe('category page committed hero gating', () => {
  beforeEach(() => {
    vi.mocked(getMerchantByIdentifier).mockReset();
    vi.mocked(getCachedCategoryPageData).mockReset();
    vi.mocked(getCachedCategoryPageGraphicsOptionsStrict).mockReset();
    categoryPageSpy.mockClear();
    categoryPageSpy.mockImplementation(defaultCategoryPageImplementation);
    categoryHubSectionsSpy.mockClear();
    mockHeaders.mockResolvedValue(new Headers());
    mockBuildStoreUrl.mockReturnValue('https://ogabassey.com');
    mockBuildRequestScopedStoreUrl.mockReturnValue('https://ogabassey.com');
    vi.mocked(getCachedCategoryPageData).mockResolvedValue(
      categoryPageData as unknown as Awaited<
        ReturnType<typeof getCachedCategoryPageData>
      >
    );
    vi.mocked(getCachedCategoryPageGraphicsOptionsStrict).mockResolvedValue([]);
    mockGetPublishedClusterPosts.mockResolvedValue([]);
    mockGetCachedProductSemanticInventory.mockReturnValue([]);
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
});
