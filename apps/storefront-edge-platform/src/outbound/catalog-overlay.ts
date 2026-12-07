import { compactCatalogEnvelopeWithinBudget } from './catalog-compaction';
import {
  isValidTenantUuid,
  MAX_OUTBOUND_RESPONSE_BYTES,
  readBoundedResponseJson,
} from './supabase-rpc';

export {
  isValidTenantUuid,
  MAX_OUTBOUND_RESPONSE_BYTES,
  readBoundedResponseJson,
};

const SHARED_ENVELOPE_KEYS = [
  'merchantId',
  'generation',
  'availabilityGeneration',
  'catalogRevision',
  'hostCatalogRevision',
  'snapshotRevision',
] as const;
const ALLOWED_SEARCH_ENVELOPE_KEYS = new Set<string>([
  ...SHARED_ENVELOPE_KEYS,
  'title',
  'categoryExists',
  'products',
  'facets',
]);
const ALLOWED_PRODUCT_ENVELOPE_KEYS = new Set<string>([
  ...SHARED_ENVELOPE_KEYS,
  'product',
]);

const ALLOWED_PUBLIC_PRODUCT_KEYS = new Set([
  'id',
  'slug',
  'sku',
  'name',
  'categorySlug',
  'categoryId',
  'categorySlugs',
  'categoryIds',
  'categoryName',
  'brand',
  'condition',
  'priceNgn',
  'price',
  'compareAtPrice',
  'compareAtPriceNgn',
  'currency',
  'inStock',
  'available',
  'has_variants',
  'requiresVariant',
  'imageUrl',
  'imageAlt',
  'image',
  'shortSpecs',
  'description',
  'canonicalPath',
  'variants',
]);

const ALLOWED_PUBLIC_VARIANT_KEYS = new Set(
  'id,sku,label,priceNgn,price,inStock,available,storage,color,condition'.split(
    ','
  )
);

function sanitizeVariantRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of ALLOWED_PUBLIC_VARIANT_KEYS) {
    if (key in rec) out[key] = rec[key];
  }
  return out;
}

function selectBoundedVariants(
  rawVariants: readonly unknown[],
  preferredSku?: string | null,
  preferredVariantId?: string | null
): Record<string, unknown>[] {
  const sanitized = rawVariants
    .map(sanitizeVariantRecord)
    .filter((v): v is Record<string, unknown> => v !== null);
  if (sanitized.length <= 100) return sanitized;
  const pinned: Record<string, unknown>[] = [];
  const purchasable: Record<string, unknown>[] = [];
  const unavailable: Record<string, unknown>[] = [];
  for (const v of sanitized) {
    if (
      (preferredVariantId && v.id === preferredVariantId) ||
      (preferredSku && v.sku === preferredSku)
    ) {
      pinned.push(v);
    } else if (v.available ?? v.inStock) {
      purchasable.push(v);
    } else {
      unavailable.push(v);
    }
  }
  return [...pinned.slice(0, 2), ...purchasable, ...unavailable].slice(0, 100);
}

function sanitizeProductRecord(
  raw: unknown,
  preferredSku?: string | null,
  preferredVariantId?: string | null
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of ALLOWED_PUBLIC_PRODUCT_KEYS) {
    if (!(key in rec)) continue;
    if (key === 'variants' && Array.isArray(rec.variants)) {
      out.variants = selectBoundedVariants(
        rec.variants,
        preferredSku,
        preferredVariantId
      );
    } else if (
      key === 'image' &&
      rec.image &&
      typeof rec.image === 'object' &&
      !Array.isArray(rec.image)
    ) {
      const img = rec.image as Record<string, unknown>;
      out.image = {
        ...(typeof img.assetId === 'string' ? { assetId: img.assetId } : {}),
        ...(typeof img.alt === 'string' ? { alt: img.alt } : {}),
      };
    } else {
      out[key] = rec[key];
    }
  }
  return out;
}

export function sanitizePublicCatalogEnvelope(
  raw: unknown,
  kind: 'search' | 'product',
  options?: {
    expectedMerchantId?: string;
    preferredSku?: string | null;
    preferredVariantId?: string | null;
  }
): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('INVALID_CATALOG_ENVELOPE');
  }
  const rec = raw as Record<string, unknown>;
  if (
    options?.expectedMerchantId &&
    (typeof rec.merchantId !== 'string' ||
      rec.merchantId.trim().toLowerCase() !==
        options.expectedMerchantId.trim().toLowerCase())
  ) {
    throw new Error('CROSS_TENANT_ENVELOPE_MISMATCH');
  }
  const allowedKeys =
    kind === 'search'
      ? ALLOWED_SEARCH_ENVELOPE_KEYS
      : ALLOWED_PRODUCT_ENVELOPE_KEYS;
  const out: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (!(key in rec)) continue;
    if (key === 'products' && Array.isArray(rec.products)) {
      out.products = rec.products
        .slice(0, 48)
        .map((p) => sanitizeProductRecord(p))
        .filter((p): p is Record<string, unknown> => p !== null);
    } else if (key === 'product') {
      out.product =
        rec.product === null
          ? null
          : sanitizeProductRecord(
              rec.product,
              options?.preferredSku,
              options?.preferredVariantId
            );
    } else if (
      key === 'facets' &&
      rec.facets &&
      typeof rec.facets === 'object' &&
      !Array.isArray(rec.facets)
    ) {
      const f = rec.facets as Record<string, unknown>;
      const pickBuckets = (arr: unknown) =>
        Array.isArray(arr)
          ? arr
              .filter((b): b is Record<string, unknown> =>
                Boolean(b && typeof b === 'object' && !Array.isArray(b))
              )
              .map((b) => ({ value: b.value, count: b.count }))
          : [];
      out.facets = {
        brands: pickBuckets(f.brands),
        conditions: pickBuckets(f.conditions),
        totalMatches: typeof f.totalMatches === 'number' ? f.totalMatches : 0,
      };
    } else out[key] = rec[key];
  }
  if (options?.expectedMerchantId) out.merchantId = options.expectedMerchantId;
  return compactCatalogEnvelopeWithinBudget(out, options);
}

export interface AvailabilityOverlayProduct {
  id: string;
  inStock: boolean;
  available: boolean;
  has_variants?: boolean;
  requiresVariant?: boolean;
  variants?: ReadonlyArray<{
    id: string;
    inStock: boolean;
    available: boolean;
  }>;
}

export function applyAvailabilityOverlayToEnvelope(
  envelope: Record<string, unknown>,
  overlayPayload: unknown
): Record<string, unknown> {
  if (
    !overlayPayload ||
    typeof overlayPayload !== 'object' ||
    Array.isArray(overlayPayload)
  ) {
    return envelope;
  }
  const ov = overlayPayload as {
    generation?: unknown;
    availabilityGeneration?: unknown;
    products?: unknown;
  };
  const items = Array.isArray(ov.products)
    ? (ov.products as AvailabilityOverlayProduct[])
    : [];
  const byProductId = new Map<string, AvailabilityOverlayProduct>();
  for (const item of items) {
    if (item && typeof item.id === 'string') byProductId.set(item.id, item);
  }

  const mergeProd = (prod: unknown): unknown => {
    if (!prod || typeof prod !== 'object' || Array.isArray(prod)) return prod;
    const p = prod as Record<string, unknown>;
    const pid = typeof p.id === 'string' ? p.id : '';
    const live = pid ? byProductId.get(pid) : undefined;
    if (!live) return p;
    const varMap = new Map(
      (live.variants ?? []).map((v) => [
        v.id,
        {
          inStock: Boolean(v.inStock),
          available: Boolean(v.available ?? v.inStock),
        },
      ])
    );
    const mergedVars = Array.isArray(p.variants)
      ? (p.variants as Record<string, unknown>[]).map((v) => {
          const liveVar = varMap.get(typeof v.id === 'string' ? v.id : '');
          return liveVar
            ? { ...v, inStock: liveVar.inStock, available: liveVar.available }
            : {
                ...v,
                inStock: Boolean(v.inStock),
                available: Boolean(v.available ?? v.inStock),
              };
        })
      : p.variants;
    return {
      ...p,
      inStock: Boolean(live.inStock),
      available: Boolean(live.available),
      ...(typeof live.has_variants === 'boolean'
        ? { has_variants: live.has_variants }
        : {}),
      ...(typeof live.requiresVariant === 'boolean'
        ? { requiresVariant: live.requiresVariant }
        : {}),
      ...(mergedVars !== undefined ? { variants: mergedVars } : {}),
    };
  };

  return {
    ...envelope,
    ...(typeof ov.generation === 'number' ? { generation: ov.generation } : {}),
    ...(typeof ov.availabilityGeneration === 'number'
      ? { availabilityGeneration: ov.availabilityGeneration }
      : {}),
    ...(Array.isArray(envelope.products)
      ? { products: envelope.products.map(mergeProd) }
      : {}),
    ...(envelope.product && typeof envelope.product === 'object'
      ? { product: mergeProd(envelope.product) }
      : {}),
  };
}
