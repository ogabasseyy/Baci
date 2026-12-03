import type { PublicBootstrap } from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExperienceContext } from './authorization';
import { createBootstrapEdgeCatalogClient } from './worker-preview-catalog-client';
import {
  enrichWorkerPreviewCategoryMemberships,
  type PreviewCatalogCategory,
} from './worker-preview-categories';
import {
  enrichWorkerPreviewProductDescriptions,
  mapPreviewAssetUrl,
} from './worker-preview-descriptions';
import {
  buildEmbeddedCatalogResult,
  isPreviewDeadlineReached,
  seedBootstrapProductsMap,
  withQueryAbortSignal,
} from './worker-preview-query-abort';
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

  const collectSnapshot = async (
    signal?: AbortSignal
  ): Promise<EmbeddedPreviewCatalog> => {
    const byId = seedBootstrapProductsMap(bootstrap, assetEntries);
    const seenRpcIds = new Set<string>();
    let upstreamTotal = 0;
    let incomplete = false;
    try {
      for (let page = 1; page <= 20; page++) {
        if (isPreviewDeadlineReached(deadlineAt, signal)) {
          incomplete = true;
          break;
        }
        const res = await withQueryAbortSignal(
          client.rpc('search_edge_storefront_catalog', {
            p_merchant_id: ctx.merchantId,
            p_limit: 48,
            p_page: page,
          }),
          signal
        );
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
            currency: bootstrap.currency,
            assetEntries,
            supabase: ctx.supabase,
            deadlineAt,
            signal,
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
            ...(typeof row.currency === 'string' && row.currency
              ? { currency: row.currency }
              : typeof existing.currency === 'string' && existing.currency
                ? { currency: existing.currency }
                : bootstrap.currency
                  ? { currency: bootstrap.currency }
                  : {}),
            available: inStockVal,
            inStock: inStockVal,
            ...(imageUrl ? { imageUrl } : {}),
          });
        }
        const rawTotal = (
          payload?.facets as { totalMatches?: unknown } | undefined
        )?.totalMatches;
        const totalMatches = typeof rawTotal === 'number' ? rawTotal : 0;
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

    const markIncomplete = () => {
      incomplete = true;
    };
    const [categories] = await Promise.all([
      enrichWorkerPreviewCategoryMemberships({
        merchantId: ctx.merchantId,
        bootstrap,
        byId,
        anonClient,
        supabase: ctx.supabase,
        deadlineAt,
        signal,
        onIncomplete: markIncomplete,
      }),
      enrichWorkerPreviewProductDescriptions({
        merchantId: ctx.merchantId,
        byId,
        anonClient,
        supabase: ctx.supabase,
        deadlineAt,
        signal,
        onIncomplete: markIncomplete,
      }),
    ]);
    const products = [
      ...seenRpcIds,
      ...[...byId.keys()].filter((id) => !seenRpcIds.has(id)),
    ]
      .map((id) => byId.get(id))
      .filter((item): item is Record<string, unknown> => Boolean(item));
    if (
      upstreamTotal > products.length ||
      isPreviewDeadlineReached(deadlineAt, signal)
    )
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
  const abortController = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      collectSnapshot(abortController.signal),
      new Promise<EmbeddedPreviewCatalog>((resolve) => {
        timer = setTimeout(() => {
          abortController.abort(new Error('PREVIEW_SNAPSHOT_DEADLINE'));
          const rows = [
            ...seedBootstrapProductsMap(bootstrap, assetEntries).values(),
          ];
          resolve(
            buildEmbeddedCatalogResult(
              bootstrap.catalog.revision,
              rows,
              [],
              rows.length,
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
