import type { getCachedCategoryPageData } from '@/lib/cached-data';
import type { RawDbProduct } from '@/lib/normalize-product';
import {
  isCategoryPageProductSlot,
  normalizeCategoryPageProducts,
  toCollectionSchemaProduct,
} from './category-page-content-helpers';

type CategoryPageData = Awaited<ReturnType<typeof getCachedCategoryPageData>>;

export function resolveCategoryPageProductGroups(input: {
  category: string;
  country: string | null | undefined;
  data: CategoryPageData;
  hubProducts?: RawDbProduct[];
  pageStartIndex: number;
  perPage: number;
  productSlots: Array<RawDbProduct | null>;
}) {
  const products = input.data.products as unknown as RawDbProduct[];
  const normalizedProducts = normalizeCategoryPageProducts(
    products,
    input.category,
    input.country
  );
  const hubNormalizedProducts = input.hubProducts
    ? normalizeCategoryPageProducts(
        input.hubProducts,
        input.category,
        input.country
      )
    : input.data.productsQueryFailed
      ? []
      : normalizedProducts;
  const paginatedNormalizedProducts = normalizeCategoryPageProducts(
    input.productSlots
      .slice(input.pageStartIndex, input.pageStartIndex + input.perPage)
      .filter(isCategoryPageProductSlot),
    input.category,
    input.country
  );
  const categoryPageProducts = input.data.productsQueryFailed
    ? paginatedNormalizedProducts
    : normalizedProducts;
  const productsArePrePaginated =
    input.data.productsArePrePaginated ||
    (input.data.productsQueryFailed && !input.data.productIdsQueryFailed);
  const collectionSchemaProducts = paginatedNormalizedProducts.map(
    toCollectionSchemaProduct
  );

  return {
    categoryPageProducts,
    collectionSchemaProducts,
    hubNormalizedProducts,
    productsArePrePaginated,
  };
}
