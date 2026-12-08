import { MAX_OUTBOUND_RESPONSE_BYTES } from './supabase-rpc';

function truncateString(value: unknown, maxChars: number): unknown {
  if (typeof value !== 'string' || value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}…`;
}

export interface PreferredVariantIdentity {
  preferredSku?: string | null;
  preferredVariantId?: string | null;
}

export function isPinnedVariant(
  v: unknown,
  preferred?: PreferredVariantIdentity
): boolean {
  if (!preferred || !v || typeof v !== 'object' || Array.isArray(v))
    return false;
  const rec = v as { id?: unknown; sku?: unknown };
  const wantId = preferred.preferredVariantId?.trim().toLowerCase();
  const wantSku = preferred.preferredSku?.trim().toLowerCase();
  const gotId =
    typeof rec.id === 'string' ? rec.id.trim().toLowerCase() : undefined;
  const gotSku =
    typeof rec.sku === 'string' ? rec.sku.trim().toLowerCase() : undefined;
  return Boolean(
    (wantId && gotId === wantId) || (wantSku && gotSku === wantSku)
  );
}

export function buildOutboundCatalogCacheKeyUrl(options: {
  merchantId: string;
  structureGen: number;
  pathname: string;
  normalizedParams: URLSearchParams;
  isSearch: boolean;
  preferred?: PreferredVariantIdentity;
}): string {
  const params = new URLSearchParams(options.normalizedParams);
  if (!options.isSearch) {
    const pinId = options.preferred?.preferredVariantId?.trim().toLowerCase();
    const pinSku = options.preferred?.preferredSku?.trim().toLowerCase();
    if (pinId) params.set('variantId', pinId);
    if (pinSku) params.set('sku', pinSku);
    params.set('__pin', `${pinId ?? ''}:${pinSku ?? ''}`);
  }
  return `https://cache.baci.internal/prod/catalog/${options.merchantId}/s/${options.structureGen}${options.pathname}?${params.toString()}`;
}

export function cachedEnvelopeSatisfiesPreferredVariant(
  envelope: Record<string, unknown>,
  preferred?: PreferredVariantIdentity
): boolean {
  const wantId = preferred?.preferredVariantId?.trim();
  const wantSku = preferred?.preferredSku?.trim();
  if (!wantId && !wantSku) return true;
  if (
    !envelope.product ||
    typeof envelope.product !== 'object' ||
    Array.isArray(envelope.product)
  ) {
    return true;
  }
  const prod = envelope.product as {
    id?: unknown;
    sku?: unknown;
    variants?: unknown;
  };
  if (isPinnedVariant(prod, preferred)) return true;
  if (!Array.isArray(prod.variants)) return true;
  if (prod.variants.some((v) => isPinnedVariant(v, preferred))) return true;
  // Single-product envelopes are never truncated below 50 variants (Pass 2 emergency cap is 50; selectBoundedVariants cap is 100).
  return prod.variants.length < 50;
}

function isVariantPurchasable(v: unknown): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const rec = v as { available?: unknown; inStock?: unknown };
  return Boolean(rec.available ?? rec.inStock);
}

function compactVariantsPreservingPurchasable(
  variants: readonly unknown[],
  variantLimit: number,
  preferred?: PreferredVariantIdentity
): unknown[] {
  if (variants.length <= variantLimit) return [...variants];
  const pinned: unknown[] = [];
  const purchasable: unknown[] = [];
  const unavailable: unknown[] = [];
  for (const v of variants) {
    if (isPinnedVariant(v, preferred)) pinned.push(v);
    else if (isVariantPurchasable(v)) purchasable.push(v);
    else unavailable.push(v);
  }
  return [...pinned.slice(0, 2), ...purchasable, ...unavailable].slice(
    0,
    variantLimit
  );
}

function compactProductItem(
  raw: unknown,
  descLimit: number | null,
  specsLimit: number | null,
  variantLimit?: number,
  preferred?: PreferredVariantIdentity
): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const prod = { ...(raw as Record<string, unknown>) };
  if (descLimit === null) {
    delete prod.description;
  } else if ('description' in prod) {
    prod.description = truncateString(prod.description, descLimit);
  }
  if (specsLimit === null) {
    delete prod.shortSpecs;
  } else if ('shortSpecs' in prod) {
    prod.shortSpecs = truncateString(prod.shortSpecs, specsLimit);
  }
  if (
    typeof variantLimit === 'number' &&
    Array.isArray(prod.variants) &&
    prod.variants.length > variantLimit
  ) {
    prod.variants = compactVariantsPreservingPurchasable(
      prod.variants,
      variantLimit,
      preferred
    );
  }
  return prod;
}

/**
 * Enforces the 256 KiB public catalog envelope ceiling by applying progressive
 * scalar truncation / emergency compact projection before rejecting.
 */
export function compactCatalogEnvelopeWithinBudget(
  envelope: Record<string, unknown>,
  preferred?: PreferredVariantIdentity
): Record<string, unknown> {
  const enc = new TextEncoder();
  const fits = (candidate: Record<string, unknown>) =>
    enc.encode(JSON.stringify(candidate)).byteLength <=
    MAX_OUTBOUND_RESPONSE_BYTES;

  if (fits(envelope)) return envelope;

  // Pass 1: Bounded scalar truncation on descriptions and shortSpecs
  const truncated: Record<string, unknown> = {
    ...envelope,
    ...(Array.isArray(envelope.products)
      ? {
          products: envelope.products.map((p) =>
            compactProductItem(p, 512, 256)
          ),
        }
      : {}),
    ...(envelope.product && typeof envelope.product === 'object'
      ? { product: compactProductItem(envelope.product, 8_192, 512) }
      : {}),
  };
  if (fits(truncated)) return truncated;

  // Pass 2: Emergency compact projection stripping list descriptions/shortSpecs and capping list variants
  const emergency: Record<string, unknown> = {
    ...truncated,
    ...(Array.isArray(truncated.products)
      ? {
          products: truncated.products.map((p) =>
            compactProductItem(p, null, null, 16, preferred)
          ),
        }
      : {}),
    ...(truncated.product && typeof truncated.product === 'object'
      ? {
          product: compactProductItem(
            truncated.product,
            2_048,
            null,
            50,
            preferred
          ),
        }
      : {}),
  };
  if (fits(emergency)) return emergency;

  throw new Error('OUTBOUND_RESPONSE_OVERSIZE');
}

export function overlayRevealsOmittedPurchasableVariant(
  envelope: Record<string, unknown>,
  overlayPayload: unknown
): boolean {
  if (
    !overlayPayload ||
    typeof overlayPayload !== 'object' ||
    Array.isArray(overlayPayload)
  ) {
    return false;
  }
  const rawItems = (overlayPayload as { products?: unknown }).products;
  if (!Array.isArray(rawItems) || rawItems.length === 0) return false;
  const liveById = new Map<
    string,
    ReadonlyArray<{ id?: unknown; inStock?: unknown; available?: unknown }>
  >();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as { id?: unknown; variants?: unknown };
    if (typeof rec.id === 'string' && Array.isArray(rec.variants)) {
      liveById.set(rec.id, rec.variants);
    }
  }
  if (liveById.size === 0) return false;

  const hasMissingPurchasable = (prod: unknown): boolean => {
    if (!prod || typeof prod !== 'object' || Array.isArray(prod)) return false;
    const p = prod as { id?: unknown; variants?: unknown };
    if (typeof p.id !== 'string' || !Array.isArray(p.variants)) return false;
    const liveVars = liveById.get(p.id);
    if (!liveVars) return false;
    const retainedIds = new Set(
      p.variants
        .map((v) =>
          v && typeof v === 'object' && !Array.isArray(v)
            ? (v as { id?: unknown }).id
            : undefined
        )
        .filter((id): id is string => typeof id === 'string')
    );
    return liveVars.some(
      (lv) =>
        lv &&
        typeof lv === 'object' &&
        typeof lv.id === 'string' &&
        Boolean(lv.available ?? lv.inStock) &&
        !retainedIds.has(lv.id)
    );
  };

  if (
    Array.isArray(envelope.products) &&
    envelope.products.some(hasMissingPurchasable)
  ) {
    return true;
  }
  return hasMissingPurchasable(envelope.product);
}
