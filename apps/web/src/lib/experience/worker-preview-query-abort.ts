import type { PublicBootstrap } from '@baci/shared/experience';
import {
  type PreviewCatalogCategory,
  pickNonEmptyStrings,
} from './worker-preview-categories';
import { mapPreviewAssetUrl } from './worker-preview-html';
import type { EmbeddedPreviewCatalog } from './worker-preview-state';

const SEED_STRING_KEYS = [
  'sku',
  'brand',
  'condition',
  'categorySlug',
  'categoryId',
  'description',
  'shortSpecs',
] as const;

export function isPreviewDeadlineReached(
  deadlineAt: number,
  signal?: AbortSignal
): boolean {
  return Boolean(signal?.aborted) || Date.now() >= deadlineAt;
}

export function withQueryAbortSignal<T>(query: T, signal?: AbortSignal): T {
  if (
    !signal ||
    !query ||
    (typeof query !== 'object' && typeof query !== 'function') ||
    typeof (query as { abortSignal?: unknown }).abortSignal !== 'function'
  ) {
    return query;
  }
  return (
    query as unknown as { abortSignal: (s: AbortSignal) => T }
  ).abortSignal(signal);
}

export interface PaginatableQueryLike {
  abortSignal?: (signal: AbortSignal) => PaginatableQueryLike;
  range?: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  limit: (n: number) => PromiseLike<{ data: unknown; error: unknown }>;
}

export function executeBoundedPageQuery(
  query: PaginatableQueryLike,
  from: number,
  pageSize: number,
  signal?: AbortSignal
): PromiseLike<{ data: unknown; error: unknown }> {
  const preBound = withQueryAbortSignal(query, signal);
  const resPromise =
    typeof preBound.range === 'function'
      ? preBound.range(from, from + pageSize - 1)
      : preBound.limit(pageSize);
  return preBound === query
    ? withQueryAbortSignal(resPromise, signal)
    : resPromise;
}

export function seedBootstrapProductsMap(
  bootstrap: PublicBootstrap,
  assetEntries: Readonly<Record<string, string>>
): Map<string, Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>();
  for (const item of bootstrap.catalog.products) {
    const extra = item as unknown as Record<string, unknown>;
    const imageUrl = mapPreviewAssetUrl('', item.image?.assetId, assetEntries);
    const requiresVariant =
      typeof item.requiresVariant === 'boolean'
        ? item.requiresVariant
        : Boolean(extra.has_variants) || item.variants.length > 0;
    byId.set(item.id, {
      id: item.id,
      slug: item.slug,
      name: item.name,
      price: item.price,
      priceNgn: item.price,
      currency: item.currency,
      available: item.available,
      inStock: item.available,
      requiresVariant,
      has_variants: requiresVariant,
      ...pickNonEmptyStrings(extra, SEED_STRING_KEYS),
      ...(item.canonicalPath ? { canonicalPath: item.canonicalPath } : {}),
      ...(item.image ? { image: item.image, imageAlt: item.image.alt } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      variants: item.variants.map((v) => ({
        id: v.id,
        label: v.label,
        price: v.price,
        priceNgn: v.price,
        available: v.available,
        inStock: v.available,
        ...pickNonEmptyStrings(v as unknown as Record<string, unknown>, [
          'sku',
        ]),
      })),
    });
  }
  return byId;
}

export function buildEmbeddedCatalogResult(
  revision: string,
  products: Record<string, unknown>[],
  categories: PreviewCatalogCategory[],
  upstreamTotalMatches: number,
  incomplete: boolean
): EmbeddedPreviewCatalog {
  const countFacet = (key: 'brand' | 'condition') => {
    const counts = new Map<string, number>();
    for (const p of products) {
      const val = p[key];
      if (typeof val === 'string' && val)
        counts.set(val, (counts.get(val) ?? 0) + 1);
    }
    return Array.from(counts, ([value, count]) => ({ value, count }));
  };
  return {
    revision,
    products,
    categories,
    ...(incomplete ? { incomplete: true } : {}),
    facets: {
      brands: countFacet('brand'),
      conditions: countFacet('condition'),
      totalMatches: Math.max(products.length, upstreamTotalMatches),
    },
  };
}
