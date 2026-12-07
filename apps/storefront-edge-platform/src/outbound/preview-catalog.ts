import {
  MAX_OUTBOUND_RPC_RAW_BYTES,
  readBoundedResponseJson,
} from './supabase-rpc';

interface StagedPreviewCatalogPayload {
  merchantId?: unknown;
  generation?: unknown;
  availabilityGeneration?: unknown;
  products?: unknown;
  shardCount?: unknown;
}

const MAX_PREVIEW_CATALOG_SHARDS = 64;

function matchesProductQualifiers(
  item: Record<string, unknown>,
  catSlug: string | null,
  catId: string | null,
  brand: string | null,
  condition: string | null
): boolean {
  if (catSlug && catSlug !== 'all') {
    const itemCat =
      typeof item.categorySlug === 'string'
        ? item.categorySlug.toLowerCase()
        : '';
    if (itemCat !== catSlug) return false;
  }
  if (catId) {
    const itemCatId =
      typeof item.categoryId === 'string' ? item.categoryId.toLowerCase() : '';
    if (itemCatId !== catId.toLowerCase()) return false;
  }
  if (brand) {
    const itemBrand =
      typeof item.brand === 'string' ? item.brand.toLowerCase() : '';
    if (itemBrand !== brand) return false;
  }
  if (condition) {
    const itemCond =
      typeof item.condition === 'string' ? item.condition.toLowerCase() : '';
    if (itemCond !== condition) return false;
  }
  return true;
}

/**
 * Evaluates `/v1/search` and `/v1/product` against the tenant-and-digest-pinned
 * R2 preview catalog snapshot (`releases/<merchantId>/previews/<buildDigest>/catalog.json`)
 * when an unpublished merchant previews a WfP Worker build.
 */
export interface PreviewCatalogBucketLike {
  get(key: string): Promise<{ body: ReadableStream | null } | null>;
}

export async function queryStagedPreviewCatalogFromR2(options: {
  bucket: PreviewCatalogBucketLike | undefined;
  merchantId: string;
  buildDigest: string;
  isSearch: boolean;
  normalizedParams: URLSearchParams;
}): Promise<Record<string, unknown> | null> {
  const { bucket, merchantId, buildDigest, isSearch, normalizedParams } =
    options;
  if (!bucket || !/^[a-f0-9]{64}$/i.test(buildDigest)) return null;
  const normalizedMerchantId = merchantId.toLowerCase();
  const normalizedDigest = buildDigest.toLowerCase();
  const basePrefix = `releases/${normalizedMerchantId}/previews/${normalizedDigest}`;
  const key = `${basePrefix}/catalog.json`;
  const obj = await bucket.get(key);
  if (!obj?.body) return null;

  const raw = (await readBoundedResponseJson(
    new Response(obj.body),
    MAX_OUTBOUND_RPC_RAW_BYTES
  )) as StagedPreviewCatalogPayload | null;
  if (
    !raw ||
    typeof raw !== 'object' ||
    typeof raw.merchantId !== 'string' ||
    raw.merchantId.toLowerCase() !== normalizedMerchantId
  ) {
    return null;
  }

  const toProductRecords = (arr: unknown): Record<string, unknown>[] =>
    Array.isArray(arr)
      ? arr.filter(
          (p): p is Record<string, unknown> =>
            Boolean(p) && typeof p === 'object' && !Array.isArray(p)
        )
      : [];

  let items: Record<string, unknown>[];
  if (Array.isArray(raw.products)) {
    items = toProductRecords(raw.products);
  } else if (
    typeof raw.shardCount === 'number' &&
    Number.isInteger(raw.shardCount) &&
    raw.shardCount >= 0 &&
    raw.shardCount <= MAX_PREVIEW_CATALOG_SHARDS
  ) {
    items = [];
    for (let idx = 0; idx < raw.shardCount; idx++) {
      const shardObj = await bucket.get(
        `${basePrefix}/shards/shard-${idx}.json`
      );
      if (!shardObj?.body) return null;
      const shardRaw = (await readBoundedResponseJson(
        new Response(shardObj.body),
        MAX_OUTBOUND_RPC_RAW_BYTES
      )) as StagedPreviewCatalogPayload | null;
      if (
        !shardRaw ||
        typeof shardRaw !== 'object' ||
        typeof shardRaw.merchantId !== 'string' ||
        shardRaw.merchantId.toLowerCase() !== normalizedMerchantId ||
        !Array.isArray(shardRaw.products)
      ) {
        return null;
      }
      items.push(...toProductRecords(shardRaw.products));
    }
  } else {
    return null;
  }
  const catSlug = normalizedParams.get('category')?.toLowerCase() ?? null;
  const catId = normalizedParams.get('categoryId') ?? null;
  const brand = normalizedParams.get('brand')?.toLowerCase() ?? null;
  const condition = normalizedParams.get('condition')?.toLowerCase() ?? null;

  if (isSearch) {
    const q = normalizedParams.get('q')?.toLowerCase() ?? '';
    const matched = items.filter((item) => {
      if (!matchesProductQualifiers(item, catSlug, catId, brand, condition)) {
        return false;
      }
      if (!q) return true;
      const fields = [
        item.name,
        item.slug,
        item.brand,
        item.sku,
        item.shortSpecs,
      ];
      return fields.some(
        (f) => typeof f === 'string' && f.toLowerCase().includes(q)
      );
    });

    const brandCounts = new Map<string, number>();
    const condCounts = new Map<string, number>();
    for (const item of matched) {
      const b =
        typeof item.brand === 'string' && item.brand.trim()
          ? item.brand.trim()
          : 'Generic';
      const c =
        typeof item.condition === 'string' && item.condition.trim()
          ? item.condition.trim()
          : 'new';
      brandCounts.set(b, (brandCounts.get(b) ?? 0) + 1);
      condCounts.set(c, (condCounts.get(c) ?? 0) + 1);
    }

    const rawLimit = Number(normalizedParams.get('limit') ?? '24');
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(Math.trunc(rawLimit), 1), 48)
      : 24;
    const rawPage = Number(normalizedParams.get('page') ?? '1');
    const page = Number.isFinite(rawPage)
      ? Math.min(Math.max(Math.trunc(rawPage), 1), 200)
      : 1;
    const start = (page - 1) * limit;
    const categoryExists =
      (!catSlug || catSlug === 'all') && !catId
        ? true
        : items.some((i) =>
            matchesProductQualifiers(i, catSlug, catId, null, null)
          );

    return {
      merchantId,
      generation: 1,
      availabilityGeneration: 1,
      title: 'Storefront Preview',
      categoryExists,
      products: matched.slice(start, start + limit),
      facets: {
        brands: Array.from(brandCounts.entries()).map(([value, count]) => ({
          value,
          count,
        })),
        conditions: Array.from(condCounts.entries()).map(([value, count]) => ({
          value,
          count,
        })),
        totalMatches: matched.length,
      },
    };
  }

  const productSlug =
    normalizedParams.get('productSlug')?.toLowerCase() ?? null;
  const productId = normalizedParams.get('productId')?.toLowerCase() ?? null;
  const sku = normalizedParams.get('sku')?.toLowerCase() ?? null;
  const found =
    items.find((item) => {
      if (!matchesProductQualifiers(item, catSlug, catId, null, null)) {
        return false;
      }
      if (
        productSlug &&
        (typeof item.slug !== 'string' ||
          item.slug.toLowerCase() !== productSlug)
      ) {
        return false;
      }
      if (
        productId &&
        (typeof item.id !== 'string' || item.id.toLowerCase() !== productId)
      ) {
        return false;
      }
      if (sku) {
        const directSku =
          typeof item.sku === 'string' && item.sku.toLowerCase() === sku;
        const varSku =
          Array.isArray(item.variants) &&
          item.variants.some(
            (v) =>
              v &&
              typeof v === 'object' &&
              typeof (v as { sku?: unknown }).sku === 'string' &&
              (v as { sku: string }).sku.toLowerCase() === sku
          );
        if (!directSku && !varSku) return false;
      }
      return Boolean(productSlug || productId || sku);
    }) ?? null;

  return {
    merchantId,
    generation: 1,
    availabilityGeneration: 1,
    product: found,
  };
}
