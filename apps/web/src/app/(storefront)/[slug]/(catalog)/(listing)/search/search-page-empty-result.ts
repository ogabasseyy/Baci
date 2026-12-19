import type { StorefrontSearchProductsPage } from '@/lib/storefront-search';

export const EMPTY_SEARCH_RESULT: StorefrontSearchProductsPage = {
  count: 0,
  didYouMean: null,
  productIds: [],
  products: [],
  query: '',
};
