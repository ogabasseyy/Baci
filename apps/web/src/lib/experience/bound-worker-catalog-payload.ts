// Matches MAX_CATALOG_RESPONSE_BYTES (262_144) and MAX_PRODUCT_VARIANTS (100) in @baci/storefront-compiler.
export const MAX_WORKER_CATALOG_RESPONSE_BYTES = 262_144;
const TARGET_CATALOG_JSON_BYTES = 256_000;
const MAX_WORKER_PRODUCT_VARIANTS = 100;
const MAX_WORKER_FACET_BUCKETS = 100;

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
const ALLOWED_PUBLIC_VARIANT_KEYS = new Set(
  'id|sku|label|storage|color|condition|priceNgn|price|compareAtPrice|compareAtPriceNgn|inStock|available'.split(
    '|'
  )
);

function pickAllowedKeys(
  rec: Record<string, unknown>,
  allowlist: ReadonlySet<string>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (allowlist.has(k)) out[k] = v;
  }
  return out;
}

function sanitizePublicVariantRecord(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  return pickAllowedKeys(
    raw as Record<string, unknown>,
    ALLOWED_PUBLIC_VARIANT_KEYS
  );
}

function sanitizePublicImageField(raw: unknown): unknown {
  if (raw === null || typeof raw === 'string') return raw;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (typeof rec.assetId === 'string') out.assetId = rec.assetId;
  if (typeof rec.alt === 'string') out.alt = rec.alt;
  return out;
}

function sliceUtf16Safe(value: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  if (value.length <= maxChars) return value;
  const last = value.charCodeAt(maxChars - 1);
  return value.slice(
    0,
    last >= 0xd800 && last <= 0xdbff ? maxChars - 1 : maxChars
  );
}

function isVariantPurchasableRecord(v: unknown): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const rec = v as Record<string, unknown>;
  return rec.available === true || rec.inStock === true;
}

function capProductRecord(
  raw: unknown,
  maxVariants: number,
  compactText: boolean,
  preferredSku?: string | null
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
    const pinned: unknown[] = [];
    const purchasable: unknown[] = [];
    const rest: unknown[] = [];
    for (const item of origVars) {
      const sku =
        item && typeof item === 'object' && !Array.isArray(item)
          ? (item as Record<string, unknown>).sku
          : undefined;
      if (wantSku && sku === wantSku) pinned.push(item);
      else if (isVariantPurchasableRecord(item)) purchasable.push(item);
      else rest.push(item);
    }
    nextVars = [...pinned, ...purchasable, ...rest].slice(0, cap);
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

function sanitizeFacetBucket(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const rec = raw as Record<string, unknown>;
  return { value: rec.value, count: rec.count };
}

function capFacetsRecord(raw: unknown, minTotalMatches: number): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const f = raw as Record<string, unknown>;
  const brands = Array.isArray(f.brands)
    ? f.brands.slice(0, MAX_WORKER_FACET_BUCKETS).map(sanitizeFacetBucket)
    : undefined;
  const conditions = Array.isArray(f.conditions)
    ? f.conditions.slice(0, MAX_WORKER_FACET_BUCKETS).map(sanitizeFacetBucket)
    : undefined;
  const rawTotal = typeof f.totalMatches === 'number' ? f.totalMatches : 0;
  return {
    ...(brands !== undefined ? { brands } : {}),
    ...(conditions !== undefined ? { conditions } : {}),
    totalMatches: Math.max(rawTotal, minTotalMatches),
  };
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

  let lo = 0;
  let hi = compactList.length;
  let best: Record<string, unknown> = {
    ...base,
    products: [],
    ...(facets !== undefined ? { facets } : {}),
  };
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const attempt: Record<string, unknown> = {
      ...base,
      products: compactList.slice(0, mid),
      ...(facets !== undefined ? { facets } : {}),
    };
    if (fitsCatalogBudget(attempt)) {
      best = attempt;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

export function boundWorkerCatalogProductPayload(
  rawPayload: unknown,
  preferredSku?: string | null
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
  if (!base.product || typeof base.product !== 'object') return base;

  for (const [tier, compact] of [
    [MAX_WORKER_PRODUCT_VARIANTS, false],
    [50, false],
    [25, true],
    [10, true],
    [1, true],
  ] as const) {
    const attempt: Record<string, unknown> = {
      ...base,
      product: capProductRecord(base.product, tier, compact, preferredSku),
    };
    if (fitsCatalogBudget(attempt)) return attempt;
  }
  return {
    ...base,
    product: capProductRecord(base.product, 1, true, preferredSku),
  };
}
