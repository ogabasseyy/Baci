import type { PublicBootstrap } from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExperienceContext } from './authorization';
import { createBootstrapEdgeCatalogClient } from './worker-preview-catalog-client';
import {
  enrichWorkerPreviewCategoryMemberships,
  type PreviewCatalogCategory,
  pickNonEmptyStrings,
} from './worker-preview-categories';

export interface PreviewCatalogFacetBucket {
  value: string;
  count: number;
}

export interface EmbeddedPreviewCatalog {
  revision: string;
  products: Record<string, unknown>[];
  categories?: PreviewCatalogCategory[];
  facets: {
    brands: PreviewCatalogFacetBucket[];
    conditions: PreviewCatalogFacetBucket[];
    totalMatches: number;
  };
}

function escapeJsonForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function mapPreviewAssetUrl(
  rawUrl: unknown,
  assetId: unknown,
  assetEntries: Readonly<Record<string, string>>
): string {
  if (typeof assetId === 'string' && assetEntries[assetId]) {
    return new URL(assetEntries[assetId]).href;
  }
  if (typeof rawUrl === 'string' && rawUrl.length > 0) {
    const match = rawUrl.match(/\/assets\/([a-z0-9-]{1,80})$/i);
    if (match?.[1] && assetEntries[match[1]]) {
      return new URL(assetEntries[match[1]]).href;
    }
    return rawUrl;
  }
  return '';
}

export async function snapshotWorkerPreviewCatalog(
  ctx: Pick<ExperienceContext, 'merchantId'> & {
    supabase?: Parameters<typeof createBootstrapEdgeCatalogClient>[2];
  },
  bootstrap: PublicBootstrap,
  assetEntries: Readonly<Record<string, string>>,
  anonClient?: SupabaseClient
): Promise<EmbeddedPreviewCatalog> {
  const client =
    anonClient ??
    createBootstrapEdgeCatalogClient(ctx.merchantId, bootstrap, ctx.supabase);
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

  try {
    const seenRpcIds = new Set<string>();
    for (let page = 1; page <= 20; page++) {
      const res = await client.rpc('search_edge_storefront_catalog', {
        p_merchant_id: ctx.merchantId,
        p_limit: 48,
        p_page: page,
      });
      const payload =
        res.data && typeof res.data === 'object'
          ? (res.data as Record<string, unknown>)
          : null;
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
      if (
        rows.length < 48 ||
        newOnPage === 0 ||
        (totalMatches > 0 && seenRpcIds.size >= totalMatches) ||
        byId.size >= 512
      ) {
        break;
      }
    }
  } catch {
    // Keep bootstrap-derived preview catalog if custom RPC mock omits search.
  }

  const categories = await enrichWorkerPreviewCategoryMemberships({
    merchantId: ctx.merchantId,
    bootstrap,
    byId,
    anonClient,
    supabase: ctx.supabase,
  });
  const products = [...byId.values()];
  const brandCounts = new Map<string, number>();
  const condCounts = new Map<string, number>();
  for (const p of products) {
    if (typeof p.brand === 'string' && p.brand)
      brandCounts.set(p.brand, (brandCounts.get(p.brand) ?? 0) + 1);
    if (typeof p.condition === 'string' && p.condition)
      condCounts.set(p.condition, (condCounts.get(p.condition) ?? 0) + 1);
  }
  return {
    revision: bootstrap.catalog.revision,
    products,
    ...(categories.length > 0 ? { categories } : {}),
    facets: {
      brands: Array.from(brandCounts, ([value, count]) => ({ value, count })),
      conditions: Array.from(condCounts, ([value, count]) => ({
        value,
        count,
      })),
      totalMatches: products.length,
    },
  };
}

const STATE_MARKER = 'id="__BACI_STOREFRONT_STATE__" type="application/json">';
const SCRIPT_CLOSE = '</' + 'script>';
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export async function resolveOwnedMerchantSlug(
  ctx: Pick<ExperienceContext, 'merchantId' | 'supabase'>
): Promise<string> {
  const merchant = await ctx.supabase
    .from('merchants')
    .select('slug')
    .eq('id', ctx.merchantId)
    .maybeSingle();
  const slug = merchant.data?.slug;
  if (merchant.error || typeof slug !== 'string' || !SLUG_RE.test(slug)) {
    throw new Error('NOT_FOUND');
  }
  return slug;
}

export function normalizeWorkerCssForPreviewVault(
  cssCode: string,
  workerBuildDigest: string
): string {
  const expected = workerBuildDigest.toLowerCase();
  return cssCode.replace(
    /\/published\/[a-z0-9-]+\/([a-f0-9]{64})\/assets\/([a-z0-9-]{1,80})(?![a-z0-9-])/gi,
    (full, digest: string, assetId: string) =>
      digest.toLowerCase() === expected ? `/assets/${assetId}` : full
  );
}

export function rewriteWorkerPreviewAssetUrls(
  html: string,
  merchantSlug: string,
  workerBuildDigest: string,
  assetEntries: Readonly<Record<string, string>>
): string {
  const expectedSlug = merchantSlug.toLowerCase();
  const expectedDigest = workerBuildDigest.toLowerCase();
  return html.replace(
    /(?<=["'(\s=]|^)(?:\/published\/([a-z0-9-]+)\/([a-f0-9]{64}))?\/assets\/([a-z0-9-]{1,80})(?![a-z0-9-])/gi,
    (
      full,
      slug: string | undefined,
      digest: string | undefined,
      assetId: string
    ) => {
      if (
        (slug && slug.toLowerCase() !== expectedSlug) ||
        (digest && digest.toLowerCase() !== expectedDigest)
      ) {
        return full;
      }
      const target = assetEntries[assetId];
      return target ? new URL(target).href : full;
    }
  );
}

export function injectWorkerPreviewBootstrapState(
  html: string,
  previewCatalog: EmbeddedPreviewCatalog,
  assetEntries: Readonly<Record<string, string>> = {}
): string {
  const markerIndex = html.indexOf(STATE_MARKER);
  if (markerIndex === -1) return html;
  const contentStart = markerIndex + STATE_MARKER.length;
  const contentEnd = html.indexOf(SCRIPT_CLOSE, contentStart);
  if (contentEnd === -1) return html;
  const rawJson = html.slice(contentStart, contentEnd).trim();
  if (!rawJson) return html;
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  const previewAssets = Object.fromEntries(
    Object.entries(assetEntries).map(([id, rawUrl]) => [
      id,
      new URL(rawUrl).href,
    ])
  );
  const sanitizedState: Record<string, unknown> = {
    ...parsed,
    workerOrigin: null,
    previewCatalog,
    previewAssets,
  };
  return (
    html.slice(0, contentStart) +
    escapeJsonForInlineScript(sanitizedState) +
    html.slice(contentEnd)
  );
}
