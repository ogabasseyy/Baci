import {
  buildRefinedSearchHref,
  emptySearchRefinements,
  parseSearchRefinements,
  type SearchRefinements,
} from '@baci/shared/lib';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import {
  type CachedMerchant,
  getRequestScopedMerchant,
} from '@/lib/cached-data';
import { buildRequestScopedStoreUrl } from '@/lib/store-url';
import {
  parseStorefrontPageParam,
  STOREFRONT_PRODUCTS_PER_PAGE,
} from '@/lib/storefront-pagination';
import { getStorefrontPathPrefix } from '@/lib/storefront-path-prefix';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import {
  getStorefrontSearchProducts,
  type StorefrontSearchProductsPage,
} from '@/lib/storefront-search';
import {
  parseStorefrontSearchQueryParam,
  STOREFRONT_SEARCH_MAX_PAGE,
} from '@/lib/storefront-search-params';
import { getStorefrontSearchFacets } from '@/lib/storefront-search-refined-products';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';

export interface SearchPageDataInput {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    [key: string]: string | string[] | undefined;
    q?: string | string[];
    page?: string | string[];
  }>;
}

export interface SearchPageData {
  facets?: Awaited<ReturnType<typeof getStorefrontSearchFacets>>;
  facetError?: boolean;
  refinements?: SearchRefinements;
  invalidFilters?: boolean;
  merchant: CachedMerchant;
  page: number;
  pathPrefix: string;
  query: string;
  redirectHref: string | null;
  searchBasePath: string;
  searchFailed: boolean;
  searchResult: StorefrontSearchProductsPage | null;
  storeUrl: string;
}

/**
 * Loads everything the search results page needs: validated merchant,
 * query and page, the fetched result page (or failure flag), and a
 * redirect target when the URL needs normalization. Throws notFound for
 * unknown merchants; the caller issues redirectHref (redirect() throws, so
 * it must run outside the fetch try/catch: a failed search renders the
 * error panel instead of being swallowed here).
 */
export async function loadSearchPageData({
  params,
  searchParams,
}: SearchPageDataInput): Promise<SearchPageData> {
  const { slug } = await params;
  const rawParams = await searchParams;
  const { q: rawQuery, page: rawPage } = rawParams;
  const parsedFilters = parseSearchRefinements(rawParams);
  const refinements = parsedFilters.success
    ? parsedFilters.data
    : emptySearchRefinements();
  const invalidFilters = !parsedFilters.success;
  const query = parseStorefrontSearchQueryParam(rawQuery);
  const requestedPage = parseStorefrontPageParam(rawPage);

  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  const merchant = await getRequestScopedMerchant(slug);

  if (!merchant) {
    notFound();
  }

  if (isStorefrontUnpublished(merchant)) {
    return {
      refinements,
      invalidFilters,
      merchant,
      page: 1,
      pathPrefix: '',
      query,
      redirectHref: null,
      searchBasePath: '/search',
      searchFailed: false,
      searchResult: null,
      storeUrl: '',
    };
  }

  const headersList = await headers();
  const pathPrefix = isDomainIdentifier(slug)
    ? ''
    : getStorefrontPathPrefix(headersList, merchant);
  const searchBasePath = `${pathPrefix}/search`;
  const storeUrl = buildRequestScopedStoreUrl(merchant, headersList);
  const href = (targetQuery: string, targetPage: number) =>
    buildRefinedSearchHref(
      searchBasePath,
      targetQuery,
      refinements,
      targetPage
    );

  // Validate before searching: malformed or repeated page parameters redirect
  // to a valid page, and a page without a query collapses to the plain route.
  if (invalidFilters) {
    return {
      refinements,
      invalidFilters,
      merchant,
      page: 1,
      pathPrefix,
      query,
      redirectHref: null,
      searchBasePath,
      searchFailed: false,
      searchResult: null,
      storeUrl,
    };
  }
  if (!query) {
    if (requestedPage === null || requestedPage !== 1) {
      return {
        refinements,
        invalidFilters,
        merchant,
        page: 1,
        pathPrefix,
        query,
        redirectHref: href('', 1),
        searchBasePath,
        searchFailed: false,
        searchResult: null,
        storeUrl,
      };
    }
  } else if (requestedPage === null) {
    return {
      refinements,
      invalidFilters,
      merchant,
      page: 1,
      pathPrefix,
      query,
      redirectHref: href(query, 1),
      searchBasePath,
      searchFailed: false,
      searchResult: null,
      storeUrl,
    };
  }
  const page = requestedPage ?? 1;

  // Filters are independent of result hydration. Catch immediately so a
  // filter failure never rejects while the product request is pending.
  const facetRequest =
    query && page <= STOREFRONT_SEARCH_MAX_PAGE
      ? getStorefrontSearchFacets(merchant.id, query, refinements).then(
          (facets) => ({ facets, facetError: false }),
          () => ({
            facets: {
              brands: [],
              categories: [],
              conditions: [],
              processors: [],
              minPrice: null,
              maxPrice: null,
            },
            facetError: true,
          })
        )
      : Promise.resolve({
          facets: {
            brands: [],
            categories: [],
            conditions: [],
            processors: [],
            minPrice: null,
            maxPrice: null,
          },
          facetError: false,
        });

  let searchResult: StorefrontSearchProductsPage | null = null;
  let searchFailed = false;
  let redirectHref: string | null = null;

  if (query && !invalidFilters) {
    const fetchSearchPage = (offset: number) =>
      getStorefrontSearchProducts({
        merchantId: merchant.id,
        query,
        limit: STOREFRONT_PRODUCTS_PER_PAGE,
        offset,
        refinements,
      });

    try {
      if (page > STOREFRONT_SEARCH_MAX_PAGE) {
        // Bounded offset: resolve the true last page through a first-page
        // probe instead of issuing a giant-offset query.
        const probe = await fetchSearchPage(0);
        if (probe.count === 0) {
          redirectHref = href(query, 1);
        } else {
          const lastPage = Math.ceil(
            (probe.totalCount ?? probe.count) / STOREFRONT_PRODUCTS_PER_PAGE
          );
          redirectHref = href(
            query,
            Math.min(Math.max(lastPage, 1), STOREFRONT_SEARCH_MAX_PAGE)
          );
        }
      } else {
        // URLs cannot establish submission intent: reloads, bookmarks and
        // shared links reach this same loader. Only client activation events
        // record submissions; every results read stays silent.
        searchResult = await fetchSearchPage(
          (page - 1) * STOREFRONT_PRODUCTS_PER_PAGE
        );
        const isOutOfRange =
          page > 1 &&
          searchResult.products.length === 0 &&
          !(
            typeof searchResult.totalCount === 'number' &&
            (page - 1) * STOREFRONT_PRODUCTS_PER_PAGE < searchResult.totalCount
          );
        if (isOutOfRange) {
          // The RPC reports its total only on returned rows, so an empty
          // non-first page needs a first-page probe to distinguish a genuine
          // no-results state from an invalid page.
          const probe = await fetchSearchPage(0);
          if (probe.count === 0) {
            // A page beyond the first of an empty result set is not a
            // distinct page: normalize to the explicit first-page URL so
            // unbounded ?page=N variants never render duplicate empties
            // (and the landing never counts as a fresh submission).
            redirectHref = href(query, 1);
          } else {
            const lastPage = Math.max(
              1,
              Math.ceil(
                (probe.totalCount ?? probe.count) / STOREFRONT_PRODUCTS_PER_PAGE
              )
            );
            // The target always steps back from the requested page so a
            // pathological probe can never redirect to the same URL in a loop.
            redirectHref = href(query, Math.min(lastPage, page - 1));
          }
        }
      }
    } catch {
      searchFailed = true;
    }
  }

  const { facets, facetError } = await facetRequest;
  return {
    facets,
    facetError,
    refinements,
    invalidFilters,
    merchant,
    page,
    pathPrefix,
    query,
    redirectHref,
    searchBasePath,
    searchFailed,
    searchResult,
    storeUrl,
  };
}
