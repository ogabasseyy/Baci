import type { PublicBootstrap } from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExperienceContext } from './authorization';
import { createBootstrapEdgeCatalogClient } from './worker-preview-catalog-client';
import {
  enrichWorkerPreviewCategoryMemberships,
  type PreviewCatalogCategory,
  pickNonEmptyStrings,
} from './worker-preview-categories';
import {
  enrichWorkerPreviewProductDescriptions,
  mapPreviewAssetUrl,
} from './worker-preview-descriptions';
import { enrichUnpublishedOwnerDraftProducts } from './worker-preview-unpublished';

export {
  injectWorkerPreviewBootstrapState,
  normalizeWorkerCssForPreviewVault,
  resolveOwnedMerchantSlug,
  rewriteWorkerPreviewAssetUrls,
} from './worker-preview-html';

export interface PreviewCatalogFacetBucket {
  value: string;
  count: number;
}

export interface EmbeddedPreviewCatalog {
  revision: string;
  products: Record<string, unknown>[];
  categories?: PreviewCatalogCategory[];
  incomplete?: boolean;
  facets: {
    brands: PreviewCatalogFacetBucket[];
    conditions: PreviewCatalogFacetBucket[];
    totalMatches: number;
  };
}

function seedBootstrapProductsMap(
  bootstrap: PublicBootstrap,
  assetEntries: Readonly<Record<string, string>>
): Map<string, Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>();
  for (const item of bootstrap.catalog.products) {
    const extra = item as unknown as Record<string, unknown>;
    const imageUrl = mapPreviewAssetUrl('', item.image?.assetId, assetEntries);
    byId.set(item.id, {
      id: item.id,
      slug: item.slug,
      name: item.name,
      price: item.price,
      priceNgn: item.price,
      currency: item.currency,
      available: item.available,
      inStock: item.available,
      ...pickNonEmptyStrings(extra, [
        'sku',
        'brand',
        'condition',
        'categorySlug',
        'categoryId',
        'description',
        'shortSpecs',
      ]),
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

function buildEmbeddedCatalogResult(
  revision: string,
  products: Record<string, unknown>[],
  categories: PreviewCatalogCategory[],
  upstreamTotalMatches: number,
  incomplete: boolean
): EmbeddedPreviewCatalog {
  const brandCounts = new Map<string, number>();
  const condCounts = new Map<string, number>();
  for (const p of products) {
    if (typeof p.brand === 'string' && p.brand)
      brandCounts.set(p.brand, (brandCounts.get(p.brand) ?? 0) + 1);
    if (typeof p.condition === 'string' && p.condition)
      condCounts.set(p.condition, (condCounts.get(p.condition) ?? 0) + 1);
  }
  return {
    revision,
    products,
    categories,
    ...(incomplete ? { incomplete: true } : {}),
    facets: {
      brands: Array.from(brandCounts, ([value, count]) => ({ value, count })),
      conditions: Array.from(condCounts, ([value, count]) => ({
        value,
        count,
      })),
      totalMatches: Math.max(products.length, upstreamTotalMatches),
    },
  };
}

export async function snapshotWorkerPreviewCatalog(
  ctx: Pick<ExperienceContext, 'merchantId'> & {
    supabase?: Parameters<typeof createBootstrapEdgeCatalogClient>[2];
  },
  bootstrap: PublicBootstrap,
  assetEntries: Readonly<Record<string, string>>,
  anonClient?: SupabaseClient,
  options?: { deadlineMs?: number }
): Promise<EmbeddedPreviewCatalog> {
  const deadlineMs = options?.deadlineMs;
  const deadlineAt =
    typeof deadlineMs === 'number' && Number.isFinite(deadlineMs)
      ? Date.now() + Math.max(1, deadlineMs)
      : Number.POSITIVE_INFINITY;
  const client =
    anonClient ??
    createBootstrapEdgeCatalogClient(ctx.merchantId, bootstrap, ctx.supabase);

  const collectSnapshot = async (): Promise<EmbeddedPreviewCatalog> => {
    const byId = seedBootstrapProductsMap(bootstrap, assetEntries);
    const seenRpcIds = new Set<string>();
    let upstreamTotal = 0;
    let incomplete = false;
    try {
      for (let page = 1; page <= 20; page++) {
        if (Date.now() >= deadlineAt) {
          incomplete = true;
          break;
        }
        const res = await client.rpc('search_edge_storefront_catalog', {
          p_merchant_id: ctx.merchantId,
          p_limit: 48,
          p_page: page,
        });
        const payload =
          res.data && typeof res.data === 'object'
            ? (res.data as Record<string, unknown>)
            : null;
        if (res.error || payload?.bootstrapFallback === true) {
          incomplete = true;
          break;
        }
        if (
          payload &&
          (payload.unpublishedFallback === true ||
            ('generation' in payload && Number(payload.generation) <= 0))
        ) {
          const ownerDraft = await enrichUnpublishedOwnerDraftProducts({
            merchantId: ctx.merchantId,
            byId,
            supabase: ctx.supabase,
            deadlineAt,
          });
          if (!ownerDraft.complete) incomplete = true;
          break;
        }
        const rows = Array.isArray(payload?.products) ? payload.products : [];
        let newOnPage = 0;
        for (const raw of rows) {
          if (!raw || typeof raw !== 'object') continue;
          const row = raw as Record<string, unknown>;
          const id = typeof row.id === 'string' ? row.id : '';
          if (!id) continue;
          if (!seenRpcIds.has(id)) {
            seenRpcIds.add(id);
            newOnPage++;
          }
          const existing = byId.get(id) ?? {};
          const imgObj =
            row.image && typeof row.image === 'object'
              ? (row.image as Record<string, unknown>)
              : undefined;
          const imageUrl = mapPreviewAssetUrl(
            row.imageUrl ?? existing.imageUrl,
            imgObj?.assetId,
            assetEntries
          );
          const priceVal =
            typeof row.priceNgn === 'number'
              ? row.priceNgn
              : typeof row.price === 'number'
                ? row.price
                : Number(existing.price ?? 0);
          const inStockVal =
            typeof row.available === 'boolean'
              ? row.available
              : typeof row.inStock === 'boolean'
                ? row.inStock
                : existing.available !== false;
          byId.set(id, {
            ...existing,
            ...row,
            price: priceVal,
            priceNgn: priceVal,
            available: inStockVal,
            inStock: inStockVal,
            ...(imageUrl ? { imageUrl } : {}),
          });
        }
        const facets =
          payload?.facets && typeof payload.facets === 'object'
            ? (payload.facets as { totalMatches?: unknown })
            : undefined;
        const totalMatches =
          typeof facets?.totalMatches === 'number' ? facets.totalMatches : 0;
        if (totalMatches > upstreamTotal) upstreamTotal = totalMatches;
        const exhausted =
          rows.length < 48 ||
          newOnPage === 0 ||
          (totalMatches > 0 && seenRpcIds.size >= totalMatches);
        if (exhausted) break;
        if (byId.size >= 512 || page === 20) {
          incomplete = true;
          break;
        }
      }
    } catch {
      incomplete = true;
    }

    const [categories] = await Promise.all([
      enrichWorkerPreviewCategoryMemberships({
        merchantId: ctx.merchantId,
        bootstrap,
        byId,
        anonClient,
        supabase: ctx.supabase,
        deadlineAt,
        onIncomplete: () => {
          incomplete = true;
        },
      }),
      enrichWorkerPreviewProductDescriptions({
        merchantId: ctx.merchantId,
        byId,
        anonClient,
        supabase: ctx.supabase,
        deadlineAt,
      }),
    ]);
    const products = [
      ...seenRpcIds,
      ...[...byId.keys()].filter((id) => !seenRpcIds.has(id)),
    ]
      .map((id) => byId.get(id))
      .filter((item): item is Record<string, unknown> => Boolean(item));
    if (upstreamTotal > products.length || Date.now() >= deadlineAt)
      incomplete = true;
    return buildEmbeddedCatalogResult(
      bootstrap.catalog.revision,
      products,
      categories,
      upstreamTotal,
      incomplete
    );
  };

  if (!Number.isFinite(deadlineAt)) return collectSnapshot();
  const remainingMs = Math.max(1, deadlineAt - Date.now());
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      collectSnapshot(),
      new Promise<EmbeddedPreviewCatalog>((resolve) => {
        timer = setTimeout(() => {
          const fallbackRows = [
            ...seedBootstrapProductsMap(bootstrap, assetEntries).values(),
          ];
          resolve(
            buildEmbeddedCatalogResult(
              bootstrap.catalog.revision,
              fallbackRows,
              [],
              fallbackRows.length,
              true
            )
          );
        }, remainingMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
