import type { SupabaseClient } from '@supabase/supabase-js';
import { loadPaginatedPreviewCategoriesAndLinks } from './wfp-preview-catalog-categories';
import { enrichUnpublishedOwnerDraftProducts } from './worker-preview-unpublished';

export interface StageWfpPreviewCatalogOptions {
  merchantId: string;
  buildDigest: string;
  supabase: SupabaseClient;
  putR2Object: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
}

/**
 * Snapshots a merchant's active products, variants, and categories under the
 * caller's RLS-scoped Supabase session (never service_role) into private R2 so
 * unpublished WfP preview Workers can serve `/v1/search` and `/v1/product`.
 */
interface PreviewSupabaseLike {
  from: (table: string) => { select?: unknown };
}

const MAX_PREVIEW_CATALOG_OBJECT_BYTES = 1_500_000;
const MAX_PREVIEW_CATALOG_SHARDS = 64;

const ALLOWED_PREVIEW_PRODUCT_KEYS = new Set(
  'id,slug,sku,name,categorySlug,categoryId,categorySlugs,categoryIds,categoryName,brand,condition,priceNgn,price,compareAtPrice,compareAtPriceNgn,currency,inStock,available,has_variants,requiresVariant,imageUrl,imageAlt,image,shortSpecs,description,canonicalPath,createdAt,variants'.split(
    ','
  )
);
const ALLOWED_PREVIEW_VARIANT_KEYS = new Set(
  'id,sku,label,priceNgn,price,inStock,available,storage,color,condition'.split(
    ','
  )
);

export function projectPublicPreviewProduct(
  raw: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ALLOWED_PREVIEW_PRODUCT_KEYS) {
    if (!(key in raw)) continue;
    if (key === 'variants') {
      out.variants = Array.isArray(raw.variants)
        ? raw.variants
            .filter(
              (v): v is Record<string, unknown> =>
                Boolean(v) && typeof v === 'object' && !Array.isArray(v)
            )
            .map((v) => {
              const cleanVar: Record<string, unknown> = {};
              for (const vk of ALLOWED_PREVIEW_VARIANT_KEYS) {
                if (vk in v) cleanVar[vk] = v[vk];
              }
              return cleanVar;
            })
        : [];
    } else {
      out[key] = raw[key];
    }
  }
  return out;
}

function compactOversizePreviewProduct(
  prod: Record<string, unknown>,
  aggressive = false
): Record<string, unknown> {
  const next = { ...prod };
  const descMax = aggressive ? 2_048 : 16_384;
  const specsMax = aggressive ? 256 : 1_024;
  const varMax = aggressive ? 32 : 100;
  if (
    typeof next.description === 'string' &&
    next.description.length > descMax
  ) {
    next.description = `${next.description.slice(0, descMax)}…`;
  }
  if (
    typeof next.shortSpecs === 'string' &&
    next.shortSpecs.length > specsMax
  ) {
    next.shortSpecs = `${next.shortSpecs.slice(0, specsMax)}…`;
  }
  if (Array.isArray(next.variants) && next.variants.length > varMax) {
    next.variants = next.variants.slice(0, varMax);
  }
  return next;
}

function partitionPreviewProductsIntoShards(
  merchantId: string,
  items: readonly Record<string, unknown>[],
  enc: TextEncoder
): Uint8Array[] {
  const shards: Uint8Array[] = [];
  let bucket: Record<string, unknown>[] = [];

  const flushBucket = () => {
    if (bucket.length === 0) return;
    shards.push(
      enc.encode(
        JSON.stringify({
          merchantId,
          shardIndex: shards.length,
          products: bucket,
        })
      )
    );
    bucket = [];
  };

  for (const rawItem of items) {
    let item = compactOversizePreviewProduct(rawItem, false);
    if (
      enc.encode(
        JSON.stringify({ merchantId, shardIndex: 0, products: [item] })
      ).byteLength > MAX_PREVIEW_CATALOG_OBJECT_BYTES
    ) {
      item = compactOversizePreviewProduct(rawItem, true);
    }
    const candidate = [...bucket, item];
    const candidateBytes = enc.encode(
      JSON.stringify({
        merchantId,
        shardIndex: shards.length,
        products: candidate,
      })
    );
    if (candidateBytes.byteLength <= MAX_PREVIEW_CATALOG_OBJECT_BYTES) {
      bucket = candidate;
      continue;
    }
    if (bucket.length === 0) {
      throw new Error('WFP_PREVIEW_CATALOG_STAGE_OVERSIZE');
    }
    flushBucket();
    const singleBytes = enc.encode(
      JSON.stringify({
        merchantId,
        shardIndex: shards.length,
        products: [item],
      })
    );
    if (singleBytes.byteLength > MAX_PREVIEW_CATALOG_OBJECT_BYTES) {
      throw new Error('WFP_PREVIEW_CATALOG_STAGE_OVERSIZE');
    }
    bucket = [item];
  }
  flushBucket();
  return shards;
}

export async function stageWfpPreviewCatalogSnapshot(
  options: StageWfpPreviewCatalogOptions
): Promise<string> {
  const byId = new Map<string, Record<string, unknown>>();
  const deadlineAt = Date.now() + 8_000;
  const db = options.supabase as unknown as PreviewSupabaseLike;
  const hasProductsQuery = typeof db.from('products')?.select === 'function';

  const draftRes = await enrichUnpublishedOwnerDraftProducts({
    merchantId: options.merchantId,
    byId,
    supabase: options.supabase,
    deadlineAt,
  });
  if (hasProductsQuery && !draftRes.complete) {
    throw new Error(
      byId.size >= 512
        ? 'WFP_PREVIEW_CATALOG_EXCEEDS_MAX_PRODUCTS'
        : 'WFP_PREVIEW_CATALOG_STAGE_FAILED'
    );
  }

  const { categoriesById, secondaryCategoryIdsByProduct } =
    await loadPaginatedPreviewCategoriesAndLinks({
      merchantId: options.merchantId,
      productIds: [...byId.keys()],
      supabase: options.supabase,
    });

  const parseCreatedMs = (v: unknown): number => {
    if (typeof v === 'string' && v.trim()) {
      const parsed = Date.parse(v);
      if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
  };
  const sortedDrafts = [...byId.values()].sort((a, b) => {
    const diff = parseCreatedMs(b.createdAt) - parseCreatedMs(a.createdAt);
    return diff !== 0
      ? diff
      : String(a.id ?? '').localeCompare(String(b.id ?? ''));
  });

  const products: Record<string, unknown>[] = [];
  for (const prod of sortedDrafts) {
    const pid = typeof prod.id === 'string' ? prod.id : '';
    const catId = typeof prod.categoryId === 'string' ? prod.categoryId : '';
    const cat = catId ? categoriesById.get(catId) : undefined;
    const secondaryIds = secondaryCategoryIdsByProduct.get(pid) ?? [];
    const allCatIds = Array.from(
      new Set([...(cat ? [cat.id] : []), ...secondaryIds])
    );
    const allCatSlugs = Array.from(
      new Set(
        allCatIds
          .map((cid) => categoriesById.get(cid)?.slug ?? '')
          .filter(Boolean)
      )
    );
    const slug = typeof prod.slug === 'string' ? prod.slug : String(prod.id);
    const catSlug =
      typeof prod.categorySlug === 'string' && prod.categorySlug
        ? prod.categorySlug
        : (cat?.slug ?? allCatSlugs[0] ?? '');
    products.push(
      projectPublicPreviewProduct({
        ...prod,
        categorySlug: catSlug,
        ...(allCatIds.length > 0 ? { categoryIds: allCatIds } : {}),
        ...(allCatSlugs.length > 0 ? { categorySlugs: allCatSlugs } : {}),
        categoryName: cat?.name ?? 'General',
        canonicalPath: catSlug ? `/${catSlug}/${slug}` : `/products/${slug}`,
      })
    );
  }

  const normalizedMerchantId = options.merchantId.toLowerCase();
  const normalizedDigest = options.buildDigest.toLowerCase();
  const basePrefix = `previews/releases/${normalizedMerchantId}/${normalizedDigest}`;
  const key = `${basePrefix}/catalog.json`;
  const enc = new TextEncoder();
  const inlineBytes = enc.encode(
    JSON.stringify({
      merchantId: normalizedMerchantId,
      generation: 1,
      availabilityGeneration: 1,
      products,
    })
  );

  if (inlineBytes.byteLength <= MAX_PREVIEW_CATALOG_OBJECT_BYTES) {
    await options.putR2Object(
      key,
      inlineBytes,
      'application/json; charset=utf-8'
    );
    return key;
  }

  let shards = partitionPreviewProductsIntoShards(
    normalizedMerchantId,
    products,
    enc
  );
  if (shards.length > MAX_PREVIEW_CATALOG_SHARDS) {
    shards = partitionPreviewProductsIntoShards(
      normalizedMerchantId,
      products.map((p) => compactOversizePreviewProduct(p, true)),
      enc
    );
  }
  if (shards.length > MAX_PREVIEW_CATALOG_SHARDS) {
    throw new Error('WFP_PREVIEW_CATALOG_STAGE_OVERSIZE');
  }

  for (let idx = 0; idx < shards.length; idx++) {
    const shardBytes = shards[idx];
    if (!shardBytes) continue;
    await options.putR2Object(
      `${basePrefix}/shards/shard-${idx}.json`,
      shardBytes,
      'application/json; charset=utf-8'
    );
  }
  await options.putR2Object(
    key,
    enc.encode(
      JSON.stringify({
        merchantId: normalizedMerchantId,
        generation: 1,
        availabilityGeneration: 1,
        shardCount: shards.length,
      })
    ),
    'application/json; charset=utf-8'
  );
  return key;
}
