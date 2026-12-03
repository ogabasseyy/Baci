import 'server-only';

import { requiresProductSelection } from '@baci/shared/lib';
import { type ToolSet, tool } from 'ai';
import { z } from 'zod';
import { withLookupDeadline } from '@/ai/chat-auto-reply-shopping';
import { handleSearchProducts } from '@/ai/chat-catalog-handlers';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { createDeliveryEstimateTool } from '@/ai/ekaette-chatwoot-delivery-tool';
import { createManufacturerSpecsTool } from '@/ai/ekaette-chatwoot-specs-tool';
import {
  type ChatwootProductCard,
  projectChatwootProductCard,
} from '@/lib/chatwoot/product-card-projection';
import { readStorefrontPdpCoreSnapshot } from '@/lib/storefront-pdp-core-snapshot';
import { createPublicClient } from '@/lib/supabase/public';
import type {
  ChatDeliveryQuote,
  ChatSpecHighlight,
} from '@/schemas/chat-auto-reply';
import { chatwootProductSlugSchema } from '@/schemas/chatwoot-product-slug';

const VARIANT_LOOKUP_BUDGET_MS = 3_500;
const MAX_TOOL_RESULTS = 6;
const MAX_VARIANTS_RETURNED = 12;

export interface EkaetteToolCollector {
  discoveredProducts: Map<string, ChatProductResult>;
  inspectedProducts: Map<string, ChatwootProductCard>;
  specHighlights: ChatSpecHighlight[];
  deliveryQuote: ChatDeliveryQuote | null;
}

function stockStatusOf(product: ChatProductResult): string {
  if (requiresProductSelection(product)) return 'check_options';
  if (product.manage_stock === false) return 'in_stock';
  if (product.stock === null) return 'unknown';
  return product.stock > 0 ? 'in_stock' : 'out_of_stock';
}

function formatVariantSummary(card: ChatwootProductCard) {
  const inStock = card.variants.filter((v) => v.availability === 'in_stock');
  const outOfStockCount = card.variants.length - inStock.length;
  const conditions = [
    ...new Set(
      card.variants
        .map((v) => v.condition)
        .filter((c): c is NonNullable<typeof c> => Boolean(c))
    ),
  ];
  const prices = (inStock.length ? inStock : card.variants).map((v) => v.price);
  const minPrice = prices.length ? Math.min(...prices) : card.price;
  const maxPrice = prices.length ? Math.max(...prices) : card.price;

  return {
    slug: card.slug,
    name: card.name,
    currency: card.currency,
    availability: card.availability,
    priceRange: { min: minPrice, max: maxPrice },
    ...(conditions.length ? { conditions } : {}),
    inStockVariants: inStock.slice(0, MAX_VARIANTS_RETURNED).map((v) => ({
      attributes: v.attributes,
      ...(v.condition ? { condition: v.condition } : {}),
      price: v.price,
    })),
    inStockVariantCount: inStock.length,
    outOfStockVariantCount: outOfStockCount,
  };
}

export function createEkaetteChatwootTools(input: {
  merchantId: string;
  currency: string;
  modelId: string;
  shoppingEnabled: boolean;
  initialProducts: readonly ChatProductResult[];
}): { tools: ToolSet; collector: EkaetteToolCollector } {
  const collector: EkaetteToolCollector = {
    discoveredProducts: new Map(),
    inspectedProducts: new Map(),
    specHighlights: [],
    deliveryQuote: null,
  };

  const rememberProducts = (products: readonly ChatProductResult[]) => {
    for (const product of products) {
      const key = product.slug?.trim().toLowerCase() || product.id;
      if (key) collector.discoveredProducts.set(key, product);
    }
  };
  rememberProducts(input.initialProducts);

  const searchCatalog = tool({
    description:
      'Search the live store catalog by keyword, optional category, and optional price range. Use this for product comparisons, finding accessories, or checking another model not listed in the initial snippet.',
    inputSchema: z.object({
      query: z
        .string()
        .trim()
        .max(120)
        .describe('Singular product or brand search query (e.g. "iPhone 15")'),
      category: z
        .enum(['smartphones', 'laptops', 'tablets', 'accessories'])
        .optional()
        .describe('Optional category filter'),
      minPrice: z
        .number()
        .nonnegative()
        .optional()
        .describe('Minimum price in store currency'),
      maxPrice: z
        .number()
        .positive()
        .optional()
        .describe('Maximum price in store currency'),
    }),
    execute: async (params) => {
      if (!input.currency) {
        return {
          error:
            'Merchant currency is unavailable; hand off to a person to confirm pricing.',
          products: [],
        };
      }
      try {
        const result = await withLookupDeadline(handleSearchProducts(params));
        rememberProducts(result.products);
        return {
          total: result.total,
          currency: input.currency,
          products: result.products
            .slice(0, MAX_TOOL_RESULTS)
            .map((product) => ({
              name: product.name,
              slug: product.slug ?? null,
              brand: product.brand,
              category: product.category,
              price: product.price,
              stockStatus: stockStatusOf(product),
              requiresConfiguration: requiresProductSelection(product),
              storefrontOnly: product.has_condition_offers === true,
            })),
        };
      } catch {
        return {
          error: 'Catalog search temporarily unavailable',
          products: [],
        };
      }
    },
  });

  const getProductVariantsAndStock = tool({
    description:
      'Inspect live variants (storage, color, condition), exact variant prices, and in-stock status for a specific catalog product slug.',
    inputSchema: z.object({
      slug: z
        .string()
        .trim()
        .min(1)
        .max(160)
        .describe('Exact product slug from the catalog'),
    }),
    execute: async ({ slug }) => {
      const parsedSlug = chatwootProductSlugSchema.safeParse(slug);
      if (!parsedSlug.success || !input.currency) {
        return { found: false, reason: 'invalid_slug' };
      }
      const normalized = parsedSlug.data.toLowerCase();
      const cached = collector.inspectedProducts.get(normalized);
      if (cached) {
        return { found: true, ...formatVariantSummary(cached) };
      }
      try {
        const client = createPublicClient({
          clientInfo: 'baci-ekaette-variant-tool',
          signal: AbortSignal.timeout(VARIANT_LOOKUP_BUDGET_MS),
        });
        const snapshot = await readStorefrontPdpCoreSnapshot(client, {
          merchantId: input.merchantId,
          productSlug: parsedSlug.data,
        });
        if (snapshot.status !== 'found' || snapshot.value.kind !== 'product') {
          return { found: false, reason: 'product_unavailable' };
        }
        const projected = projectChatwootProductCard({
          merchantId: input.merchantId,
          currency: input.currency,
          product: snapshot.value.product,
          requestedSlug: parsedSlug.data,
        });
        if (!projected.ok) {
          return {
            found: false,
            reason: projected.code,
            storefrontOnly: projected.code === 'unsupported_condition_offers',
          };
        }
        collector.inspectedProducts.set(normalized, projected.product);
        return { found: true, ...formatVariantSummary(projected.product) };
      } catch {
        return { found: false, reason: 'temporarily_unavailable' };
      }
    },
  });

  const tools: ToolSet = {
    searchCatalog,
    getProductVariantsAndStock,
    getDeliveryEstimate: createDeliveryEstimateTool({
      merchantId: input.merchantId,
      currency: input.currency,
      onDeliveryQuote: (quote) => {
        collector.deliveryQuote = quote;
      },
    }),
  };

  if (input.shoppingEnabled) {
    tools.lookupManufacturerSpecs = createManufacturerSpecsTool({
      modelId: input.modelId,
      discoveredProducts: collector.discoveredProducts,
      specHighlights: collector.specHighlights,
    });
  }

  return { tools, collector };
}
