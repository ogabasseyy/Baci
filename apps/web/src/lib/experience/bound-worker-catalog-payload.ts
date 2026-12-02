// Matches MAX_CATALOG_RESPONSE_BYTES (262_144) and MAX_PRODUCT_VARIANTS (100) in @baci/storefront-compiler.
export const MAX_WORKER_CATALOG_RESPONSE_BYTES = 262_144;
const TARGET_CATALOG_JSON_BYTES = 256_000;
const MAX_WORKER_PRODUCT_VARIANTS = 100;
const MAX_WORKER_FACET_BUCKETS = 100;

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
  const prod = raw as Record<string, unknown>;
  const origVars = Array.isArray(prod.variants) ? prod.variants : null;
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
    nextVars !== origVars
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

function capFacetsRecord(raw: unknown, minTotalMatches: number): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const f = raw as Record<string, unknown>;
  const brands = Array.isArray(f.brands)
    ? f.brands.slice(0, MAX_WORKER_FACET_BUCKETS)
    : f.brands;
  const conditions = Array.isArray(f.conditions)
    ? f.conditions.slice(0, MAX_WORKER_FACET_BUCKETS)
    : f.conditions;
  const rawTotal = typeof f.totalMatches === 'number' ? f.totalMatches : 0;
  return {
    ...f,
    ...(Array.isArray(brands) ? { brands } : {}),
    ...(Array.isArray(conditions) ? { conditions } : {}),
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
  const base = rawPayload as Record<string, unknown>;
  const rawProducts = Array.isArray(base.products) ? base.products : null;
  if (!rawProducts) return rawPayload;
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
  const base = rawPayload as Record<string, unknown>;
  if (!base.product || typeof base.product !== 'object') return rawPayload;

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
