import {
  handleGetProductDetails,
  handleGetRecommendations,
  handleSearchProducts,
} from '@/ai/chat-tool-handlers';
import {
  type GetProductDetailsParams,
  type GetRecommendationsParams,
  getProductDetailsSchema,
  getRecommendationsSchema,
  type SearchProductsParams,
  searchProductsSchema,
  TOOL_DESCRIPTIONS,
} from '@/ai/chat-tools';
import { catalogPhoneTitle } from './catalog-phone-title';
import type { CreateAiSdkAgenticChatToolsOptions } from './chat-tool-runtime';
import { listingFamily, resolveMerchantOffers } from './merchant-offer';
import { constrainSearchParamsWithBudget } from './ogabassey-catalog-agent-budget';

// Reserve the first visible slots using actual, eligible model identities.
// Search rankings may overlap or contain a different model entirely.
// Keep every other offer in rank order for the planner and presentation.
function orderForComparison<T extends { name: string }>(
  products: T[],
  models: string[]
) {
  if (models.length < 2) return products;
  const leading = new Set<T>();
  for (const model of models) {
    const first = products.find(
      (product) => catalogPhoneTitle(product.name)?.model === model
    );
    if (first) leading.add(first);
  }
  return [...leading, ...products.filter((product) => !leading.has(product))];
}

export function createRecoveryCatalogTools(
  options: CreateAiSdkAgenticChatToolsOptions
) {
  // Enforce the same local requirements before presenting a card or
  // returning a tool result. A configurable parent cannot prove its SKU.
  const selected = options.selection;
  const models = options.models ?? [];
  const { catalogTenant, abortSignal } = options;
  const constrained =
    !!catalogTenant ||
    !!options.category ||
    options.wifiOnly !== undefined ||
    !!options.limit ||
    !!selected ||
    models.length > 0;
  const offers = async (
    items: Parameters<typeof resolveMerchantOffers>[0],
    limit = options.limit,
    minPrice?: number
  ) =>
    orderForComparison(
      await resolveMerchantOffers(
        options.category
          ? items.filter((item) => listingFamily(item) === options.category)
          : items,
        () => ({
          limit,
          minPrice,
          models,
          selection: selected,
          wifiOnly: options.wifiOnly,
        }),
        abortSignal
      ),
      models
    );
  return {
    searchProducts: {
      description:
        constrained && !models.length
          ? `${TOOL_DESCRIPTIONS.searchProducts} Include a product or category. If only a budget is known, ask which product the shopper needs.`
          : TOOL_DESCRIPTIONS.searchProducts,
      inputSchema: searchProductsSchema,
      execute: async (params: SearchProductsParams) => {
        // Never send arbitrary candidate labels to catalogue search.
        // Resolve the bounded set of slots locally on every tool attempt.
        const queries: SearchProductsParams[] = models.length
          ? models.map((query) => ({ ...params, query }))
          : [params];
        const results = await Promise.all(
          queries.map((query) => {
            const bounded = constrainSearchParamsWithBudget(
              query,
              options.limit
            );
            return constrained
              ? handleSearchProducts(
                  bounded,
                  catalogTenant,
                  abortSignal,
                  'ranked-option-price'
                )
              : handleSearchProducts(bounded);
          })
        );
        const found =
          results.length === 1
            ? results[0]
            : {
                products: [
                  ...new Map(
                    results.flatMap((r) =>
                      r.products.map((p) => [p.id, p] as const)
                    )
                  ).values(),
                ],
                total: 0,
              };
        const limit =
          params.maxPrice !== undefined &&
          (!options.limit || params.maxPrice < options.limit.amount)
            ? { amount: params.maxPrice, exclusive: false }
            : options.limit;
        const products = constrained
          ? await offers(found.products, limit, params.minPrice)
          : found.products;
        const result = constrained
          ? { products, total: products.length }
          : found;
        options.onToolResult?.('searchProducts', result);
        return JSON.stringify(result);
      },
    },
    getProductDetails: {
      description: TOOL_DESCRIPTIONS.getProductDetails,
      inputSchema: getProductDetailsSchema,
      execute: async (params: GetProductDetailsParams) => {
        const item = constrained
          ? await handleGetProductDetails(
              params,
              catalogTenant,
              abortSignal,
              'throw'
            )
          : await handleGetProductDetails(params);
        const result =
          constrained && item ? ((await offers([item]))[0] ?? null) : item;
        options.onToolResult?.('getProductDetails', result);
        return JSON.stringify(result);
      },
    },
    getRecommendations: {
      description: TOOL_DESCRIPTIONS.getRecommendations,
      inputSchema: getRecommendationsSchema,
      execute: async (params: GetRecommendationsParams) => {
        const items = constrained
          ? await handleGetRecommendations(
              params,
              catalogTenant,
              abortSignal,
              'throw'
            )
          : await handleGetRecommendations(params);
        const result = constrained ? await offers(items) : items;
        options.onToolResult?.('getRecommendations', result);
        return JSON.stringify(result);
      },
    },
  };
}
