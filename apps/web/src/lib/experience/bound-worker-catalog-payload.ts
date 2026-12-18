// Matches MAX_CATALOG_RESPONSE_BYTES (262_144) and MAX_PRODUCT_VARIANTS (100) in @baci/storefront-compiler.
import {
  boundCompactSearchProductRecord,
  boundEmergencyEnvelopeScalars,
  boundEmergencyFacetScalars,
  boundEmergencyProductRecord,
  capFacetsRecord,
  pickAllowedKeys,
  sanitizePublicImageField,
  sanitizePublicVariantRecord,
  sliceUtf16Safe,
} from './bound-worker-catalog-scalars';

export const MAX_WORKER_CATALOG_RESPONSE_BYTES = 262_144;
const TARGET_CATALOG_JSON_BYTES = 256_000;
const MAX_WORKER_PRODUCT_VARIANTS = 100;

const ALLOWED_SEARCH_ENVELOPE_KEYS = new Set(
  'merchantId|generation|availabilityGeneration|catalogRevision|hostCatalogRevision|snapshotRevision|title|categoryExists|products|facets'.split(
    '|'
  )
);
const ALLOWED_PRODUCT_ENVELOPE_KEYS = new Set(
  'merchantId|generation|availabilityGeneration|catalogRevision|hostCatalogRevision|snapshotRevision|product'.split(
    '|'
  )
);
const ALLOWED_PUBLIC_PRODUCT_KEYS = new Set(
  'id|slug|sku|name|categorySlug|categoryId|categorySlugs|categoryIds|categoryName|brand|condition|priceNgn|price|compareAtPrice|compareAtPriceNgn|currency|inStock|available|has_variants|requiresVariant|imageUrl|imageAlt|image|shortSpecs|description|canonicalPath|variants'.split(
    '|'
  )
);

function isVariantPurchasableRecord(v: unknown): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const rec = v as Record<string, unknown>;
  return rec.available === true || rec.inStock === true;
}

function capProductRecord(
  raw: unknown,
  maxVariants: number,
  compactText: boolean,
  preferredSku?: string | null,
  preferredVariantId?: string | null
): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const prod = pickAllowedKeys(
    raw as Record<string, unknown>,
    ALLOWED_PUBLIC_PRODUCT_KEYS
  );
  if ('image' in prod) {
    prod.image = sanitizePublicImageField(prod.image);
  }
  const origVars = Array.isArray(prod.variants)
    ? prod.variants.map(sanitizePublicVariantRecord)
    : null;
  let nextVars = origVars;
  let preservedAvail: boolean | undefined;
  if (origVars && origVars.length > maxVariants) {
    const cap = Math.max(1, maxVariants);
    preservedAvail =
      typeof prod.available === 'boolean'
        ? prod.available
        : typeof prod.inStock === 'boolean'
          ? prod.inStock
          : origVars.some(isVariantPurchasableRecord);
    const wantSku =
      typeof preferredSku === 'string' && preferredSku ? preferredSku : '';
    const wantVariantId =
      typeof preferredVariantId === 'string' && preferredVariantId
        ? preferredVariantId
        : '';
    const exactPinned: unknown[] = [];
    const pinned: unknown[] = [];
    const purchasable: unknown[] = [];
    const rest: unknown[] = [];
    for (const item of origVars) {
      const rec =
        item && typeof item === 'object' && !Array.isArray(item)
          ? (item as Record<string, unknown>)
          : undefined;
      const sku = rec?.sku;
      const vid = rec?.id !== undefined ? String(rec.id) : '';
      const matchesVid = Boolean(wantVariantId && vid === wantVariantId);
      const matchesSku = Boolean(wantSku && sku === wantSku);
      if (matchesVid && (!wantSku || matchesSku || !sku)) {
        exactPinned.push(item);
      } else if (matchesVid || matchesSku) {
        pinned.push(item);
      } else if (isVariantPurchasableRecord(item)) {
        purchasable.push(item);
      } else {
        rest.push(item);
      }
    }
    nextVars = [...exactPinned, ...pinned, ...purchasable, ...rest].slice(
      0,
      cap
    );
  }

  let next: Record<string, unknown> =
    nextVars !== null
      ? {
          ...prod,
          variants: nextVars,
          ...(preservedAvail !== undefined
            ? { available: preservedAvail, inStock: preservedAvail }
            : {}),
        }
      : prod;

  if (compactText) {
    const { description: _dropped, ...withoutDesc } = next;
    next = {
      ...withoutDesc,
      ...(typeof withoutDesc.shortSpecs === 'string' &&
      withoutDesc.shortSpecs.length > 120
        ? { shortSpecs: sliceUtf16Safe(withoutDesc.shortSpecs, 120) }
        : {}),
    };
  }
  return next;
}

function fitsCatalogBudget(payload: unknown): boolean {
  return (
    Buffer.byteLength(JSON.stringify(payload), 'utf8') <=
    TARGET_CATALOG_JSON_BYTES
  );
}

export function boundWorkerCatalogSearchPayload(rawPayload: unknown): unknown {
  if (
    !rawPayload ||
    typeof rawPayload !== 'object' ||
    Array.isArray(rawPayload)
  ) {
    return rawPayload;
  }
  const base = pickAllowedKeys(
    rawPayload as Record<string, unknown>,
    ALLOWED_SEARCH_ENVELOPE_KEYS
  );
  const rawProducts = Array.isArray(base.products) ? base.products : null;
  if (!rawProducts) return base;
  const boundedProducts = rawProducts.slice(0, 48);
  const baseTotal = Math.max(
    rawProducts.length,
    typeof (base.facets as { totalMatches?: unknown } | undefined)
      ?.totalMatches === 'number'
      ? ((base.facets as { totalMatches: number }).totalMatches ?? 0)
      : 0
  );
  const facets =
    base.facets !== undefined
      ? capFacetsRecord(base.facets, baseTotal)
      : undefined;

  let compactList: unknown[] = boundedProducts;
  for (const tier of [MAX_WORKER_PRODUCT_VARIANTS, 16, 4, 1]) {
    const compactText = tier <= 4;
    compactList = boundedProducts.map((p) =>
      capProductRecord(p, tier, compactText)
    );
    const attempt: Record<string, unknown> = {
      ...base,
      products: compactList,
      ...(facets !== undefined ? { facets } : {}),
    };
    if (fitsCatalogBudget(attempt)) return attempt;
  }

  const emergencyBase = boundEmergencyEnvelopeScalars(base);
  const emergencyFacets =
    facets !== undefined ? boundEmergencyFacetScalars(facets) : undefined;
  const scalarBoundedSearch = {
    ...emergencyBase,
    products: compactList.map((p) =>
      p && typeof p === 'object' && !Array.isArray(p)
        ? boundEmergencyProductRecord(p as Record<string, unknown>)
        : p
    ),
    ...(emergencyFacets !== undefined ? { facets: emergencyFacets } : {}),
  };
  if (fitsCatalogBudget(scalarBoundedSearch)) return scalarBoundedSearch;

  const minimalIdentitySearch = {
    ...emergencyBase,
    products: compactList.map((p) =>
      p && typeof p === 'object' && !Array.isArray(p)
        ? boundCompactSearchProductRecord(p as Record<string, unknown>)
        : {}
    ),
    ...(emergencyFacets !== undefined ? { facets: emergencyFacets } : {}),
  };
  if (!fitsCatalogBudget(minimalIdentitySearch)) {
    throw new Error('CATALOG_PAYLOAD_OVERSIZE');
  }
  return minimalIdentitySearch;
}

export function boundWorkerCatalogProductPayload(
  rawPayload: unknown,
  preferredSku?: string | null,
  preferredVariantId?: string | null
): unknown {
  if (
    !rawPayload ||
    typeof rawPayload !== 'object' ||
    Array.isArray(rawPayload)
  ) {
    return rawPayload;
  }
  const base = pickAllowedKeys(
    rawPayload as Record<string, unknown>,
    ALLOWED_PRODUCT_ENVELOPE_KEYS
  );
  if (!base.product || typeof base.product !== 'object') {
    if (fitsCatalogBudget(base)) return base;
    const boundedBase = boundEmergencyEnvelopeScalars(base);
    if (!fitsCatalogBudget(boundedBase)) {
      throw new Error('CATALOG_PAYLOAD_OVERSIZE');
    }
    return boundedBase;
  }

  for (const [tier, compact] of [
    [MAX_WORKER_PRODUCT_VARIANTS, false],
    [50, false],
    [25, true],
    [10, true],
    [1, true],
  ] as const) {
    const attempt: Record<string, unknown> = {
      ...base,
      product: capProductRecord(
        base.product,
        tier,
        compact,
        preferredSku,
        preferredVariantId
      ),
    };
    if (fitsCatalogBudget(attempt)) return attempt;
  }
  const cappedOne = capProductRecord(
    base.product,
    1,
    true,
    preferredSku,
    preferredVariantId
  ) as Record<string, unknown>;
  const emergencyAttempt: Record<string, unknown> = {
    ...boundEmergencyEnvelopeScalars(base),
    product: boundEmergencyProductRecord(cappedOne),
  };
  if (!fitsCatalogBudget(emergencyAttempt)) {
    throw new Error('CATALOG_PAYLOAD_OVERSIZE');
  }
  return emergencyAttempt;
}
