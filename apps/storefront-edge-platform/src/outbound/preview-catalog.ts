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
const MAX_PREVIEW_CATALOG_PRODUCTS = 512;
const MAX_PREVIEW_CATALOG_AGGREGATE_BYTES = 8 * 1024 * 1024;

const lowerStr = (v: unknown): string =>
  typeof v === 'string' ? v.toLowerCase() : '';

const hasLowerMatch = (arr: unknown, target: string): boolean =>
  Array.isArray(arr) && arr.some((v) => lowerStr(v).trim() === target);

function matchesProductQualifiers(
  item: Record<string, unknown>,
  catSlug: string | null,
  catId: string | null,
  brand: string | null,
  condition: string | null
): boolean {
  if (
    catSlug &&
    catSlug !== 'all' &&
    lowerStr(item.categorySlug).trim() !== catSlug &&
    !hasLowerMatch(item.categorySlugs, catSlug)
  ) {
    return false;
  }
  if (catId) {
    const targetId = catId.toLowerCase();
    if (
      lowerStr(item.categoryId).trim() !== targetId &&
      !hasLowerMatch(item.categoryIds, targetId)
    ) {
      return false;
    }
  }
  if (brand && (lowerStr(item.brand).trim() || 'generic') !== brand)
    return false;
  if (condition && (lowerStr(item.condition).trim() || 'new') !== condition)
    return false;
  return true;
}

function matchesSingleProductQuery(
  item: Record<string, unknown>,
  catSlug: string | null,
  catId: string | null,
  productSlug: string | null,
  productId: string | null,
  sku: string | null
): boolean {
  if (!matchesProductQualifiers(item, catSlug, catId, null, null)) return false;
  if (productSlug && lowerStr(item.slug) !== productSlug) return false;
  if (productId && lowerStr(item.id) !== productId) return false;
  if (sku) {
    const directSku = lowerStr(item.sku) === sku;
    const varSku =
      Array.isArray(item.variants) &&
      item.variants.some(
        (v) =>
          v &&
          typeof v === 'object' &&
          lowerStr((v as { sku?: unknown }).sku) === sku
      );
    if (!directSku && !varSku) return false;
  }
  return Boolean(productSlug || productId || sku);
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
  const readTenantPayload = async (k: string) => {
    const o = await bucket.get(k);
    if (!o?.body) return null;
    const p = (await readBoundedResponseJson(
      new Response(o.body),
      MAX_OUTBOUND_RPC_RAW_BYTES
    )) as StagedPreviewCatalogPayload | null;
    return p &&
      typeof p === 'object' &&
      typeof p.merchantId === 'string' &&
      p.merchantId.toLowerCase() === normalizedMerchantId
      ? p
      : null;
  };
  const raw = await readTenantPayload(`${basePrefix}/catalog.json`);
  if (!raw) return null;

  const toProductRecords = (arr: unknown): Record<string, unknown>[] =>
    Array.isArray(arr)
      ? arr.filter(
          (p): p is Record<string, unknown> =>
            Boolean(p) && typeof p === 'object' && !Array.isArray(p)
        )
      : [];

  const catSlug = normalizedParams.get('category')?.toLowerCase() ?? null;
  const catId = normalizedParams.get('categoryId') ?? null;
  const brand = normalizedParams.get('brand')?.toLowerCase() ?? null;
  const condition = normalizedParams.get('condition')?.toLowerCase() ?? null;
  const productSlug =
    normalizedParams.get('productSlug')?.toLowerCase() ?? null;
  const productId = normalizedParams.get('productId')?.toLowerCase() ?? null;
  const sku = normalizedParams.get('sku')?.toLowerCase() ?? null;
  const enc = new TextEncoder();
  const singleEnvelope = (product: Record<string, unknown> | null) => ({
    merchantId,
    generation: 1,
    availabilityGeneration: 1,
    product,
  });

  let items: Record<string, unknown>[];
  if (Array.isArray(raw.products)) {
    items = toProductRecords(raw.products);
    if (items.length > MAX_PREVIEW_CATALOG_PRODUCTS) return null;
  } else if (
    typeof raw.shardCount === 'number' &&
    Number.isInteger(raw.shardCount) &&
    raw.shardCount >= 0 &&
    raw.shardCount <= MAX_PREVIEW_CATALOG_SHARDS
  ) {
    items = [];
    let aggregateBytes = 0;
    let cumulativeProducts = 0;
    for (let idx = 0; idx < raw.shardCount; idx++) {
      const shardRaw = await readTenantPayload(
        `${basePrefix}/shards/shard-${idx}.json`
      );
      if (!shardRaw || !Array.isArray(shardRaw.products)) return null;
      aggregateBytes += enc.encode(
        JSON.stringify(shardRaw.products)
      ).byteLength;
      const shardItems = toProductRecords(shardRaw.products);
      cumulativeProducts += shardItems.length;
      if (
        aggregateBytes > MAX_PREVIEW_CATALOG_AGGREGATE_BYTES ||
        cumulativeProducts > MAX_PREVIEW_CATALOG_PRODUCTS
      )
        return null;
      if (!isSearch) {
        const hit = shardItems.find((item) =>
          matchesSingleProductQuery(
            item,
            catSlug,
            catId,
            productSlug,
            productId,
            sku
          )
        );
        if (hit) return singleEnvelope(hit);
      } else {
        items.push(...shardItems);
      }
    }
    if (!isSearch) return singleEnvelope(null);
  } else {
    return null;
  }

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
        item.description,
      ];
      return fields.some(
        (f) => typeof f === 'string' && f.toLowerCase().includes(q)
      );
    });
    const createdMs = (v: unknown) =>
      typeof v === 'string' && Number.isFinite(Date.parse(v))
        ? Date.parse(v)
        : typeof v === 'number' && Number.isFinite(v)
          ? v
          : 0;
    matched.sort((a, b) => {
      const diff = createdMs(b.createdAt) - createdMs(a.createdAt);
      return diff !== 0
        ? diff
        : String(a.id ?? '').localeCompare(String(b.id ?? ''));
    });

    const brandCounts = new Map<string, number>();
    const condCounts = new Map<string, number>();
    const labelOr = (v: unknown, fb: string) =>
      typeof v === 'string' && v.trim() ? v.trim() : fb;
    for (const item of matched) {
      const b = labelOr(item.brand, 'Generic');
      const c = labelOr(item.condition, 'new');
      brandCounts.set(b, (brandCounts.get(b) ?? 0) + 1);
      condCounts.set(c, (condCounts.get(c) ?? 0) + 1);
    }
    const clampInt = (raw: string | null, def: number, max: number) => {
      const n = Number(raw ?? String(def));
      return Number.isFinite(n)
        ? Math.min(Math.max(Math.trunc(n), 1), max)
        : def;
    };
    const limit = clampInt(normalizedParams.get('limit'), 24, 48);
    const page = clampInt(normalizedParams.get('page'), 1, 200);
    const start = (page - 1) * limit;
    const categoryExists =
      (!catSlug || catSlug === 'all') && !catId
        ? true
        : items.some((i) =>
            matchesProductQualifiers(i, catSlug, catId, null, null)
          );
    const toFacets = (m: Map<string, number>) =>
      Array.from(m.entries()).map(([value, count]) => ({ value, count }));

    return {
      merchantId,
      generation: 1,
      availabilityGeneration: 1,
      title: 'Storefront Preview',
      categoryExists,
      products: matched.slice(start, start + limit),
      facets: {
        brands: toFacets(brandCounts),
        conditions: toFacets(condCounts),
        totalMatches: matched.length,
      },
    };
  }

  const found =
    items.find((item) =>
      matchesSingleProductQuery(
        item,
        catSlug,
        catId,
        productSlug,
        productId,
        sku
      )
    ) ?? null;
  return {
    merchantId,
    generation: 1,
    availabilityGeneration: 1,
    product: found,
  };
}
