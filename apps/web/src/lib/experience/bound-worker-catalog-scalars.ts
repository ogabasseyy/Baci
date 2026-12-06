const MAX_WORKER_FACET_BUCKETS = 100;

const ALLOWED_PUBLIC_VARIANT_KEYS = new Set(
  'id|sku|label|storage|color|condition|priceNgn|price|compareAtPrice|compareAtPriceNgn|inStock|available'.split(
    '|'
  )
);

export function pickAllowedKeys(
  rec: Record<string, unknown>,
  allowlist: ReadonlySet<string>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (allowlist.has(k)) out[k] = v;
  }
  return out;
}

export function sanitizePublicVariantRecord(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  return pickAllowedKeys(
    raw as Record<string, unknown>,
    ALLOWED_PUBLIC_VARIANT_KEYS
  );
}

export function sanitizePublicImageField(raw: unknown): unknown {
  if (raw === null || typeof raw === 'string') return raw;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (typeof rec.assetId === 'string') out.assetId = rec.assetId;
  if (typeof rec.alt === 'string') out.alt = rec.alt;
  return out;
}

function sanitizeFacetBucket(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const rec = raw as Record<string, unknown>;
  return { value: rec.value, count: rec.count };
}

export function capFacetsRecord(
  raw: unknown,
  minTotalMatches: number
): unknown {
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

export function sliceUtf16Safe(value: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  if (value.length <= maxChars) return value;
  const last = value.charCodeAt(maxChars - 1);
  return value.slice(
    0,
    last >= 0xd800 && last <= 0xdbff ? maxChars - 1 : maxChars
  );
}

function capScalarFields(
  rec: Record<string, unknown>,
  limits: Readonly<Record<string, number>>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...rec };
  for (const [key, maxChars] of Object.entries(limits)) {
    if (typeof out[key] === 'string') {
      out[key] = sliceUtf16Safe(out[key] as string, maxChars);
    }
  }
  return out;
}

const PRODUCT_SCALAR_LIMITS: Readonly<Record<string, number>> = {
  id: 256,
  slug: 256,
  sku: 256,
  name: 512,
  categorySlug: 256,
  categoryId: 256,
  categoryName: 256,
  brand: 256,
  condition: 256,
  currency: 32,
  imageUrl: 2048,
  imageAlt: 512,
  canonicalPath: 512,
};

const VARIANT_SCALAR_LIMITS: Readonly<Record<string, number>> = {
  id: 256,
  sku: 256,
  label: 256,
  storage: 128,
  color: 128,
  condition: 128,
};

const ENVELOPE_SCALAR_LIMITS: Readonly<Record<string, number>> = {
  merchantId: 128,
  catalogRevision: 256,
  hostCatalogRevision: 256,
  snapshotRevision: 256,
  title: 256,
};

export function boundEmergencyEnvelopeScalars(
  base: Record<string, unknown>
): Record<string, unknown> {
  return capScalarFields(base, ENVELOPE_SCALAR_LIMITS);
}

export function boundEmergencyFacetScalars(facets: unknown): unknown {
  if (!facets || typeof facets !== 'object' || Array.isArray(facets)) {
    return facets;
  }
  const rec = facets as Record<string, unknown>;
  const capBuckets = (list: unknown) =>
    Array.isArray(list)
      ? list.slice(0, 32).map((b) => {
          if (!b || typeof b !== 'object' || Array.isArray(b)) return b;
          const item = b as Record<string, unknown>;
          return {
            value:
              typeof item.value === 'string'
                ? sliceUtf16Safe(item.value, 128)
                : item.value,
            count: item.count,
          };
        })
      : undefined;
  const brands = capBuckets(rec.brands);
  const conditions = capBuckets(rec.conditions);
  return {
    ...(brands !== undefined ? { brands } : {}),
    ...(conditions !== undefined ? { conditions } : {}),
    totalMatches: typeof rec.totalMatches === 'number' ? rec.totalMatches : 0,
  };
}

export function boundEmergencyProductRecord(
  product: Record<string, unknown>
): Record<string, unknown> {
  const {
    description: _desc,
    shortSpecs: _specs,
    ...rest
  } = capScalarFields(product, PRODUCT_SCALAR_LIMITS);
  const out: Record<string, unknown> = { ...rest };
  if (out.image && typeof out.image === 'object' && !Array.isArray(out.image)) {
    out.image = capScalarFields(out.image as Record<string, unknown>, {
      assetId: 128,
      alt: 512,
    });
  } else if (typeof out.image === 'string') {
    out.image = sliceUtf16Safe(out.image, 2048);
  }
  for (const arrKey of ['categorySlugs', 'categoryIds'] as const) {
    if (Array.isArray(out[arrKey])) {
      out[arrKey] = (out[arrKey] as unknown[])
        .filter((v): v is string => typeof v === 'string')
        .slice(0, 32)
        .map((v) => sliceUtf16Safe(v, 256));
    }
  }
  if (Array.isArray(out.variants)) {
    out.variants = (out.variants as unknown[]).slice(0, 1).map((v) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
      return capScalarFields(
        v as Record<string, unknown>,
        VARIANT_SCALAR_LIMITS
      );
    });
  }
  return out;
}

const MINIMAL_SEARCH_PRODUCT_LIMITS: Readonly<Record<string, number>> = {
  id: 256,
  slug: 256,
  sku: 64,
  name: 48,
  currency: 8,
};

const MINIMAL_SEARCH_VARIANT_LIMITS: Readonly<Record<string, number>> = {
  id: 128,
  sku: 48,
  label: 32,
};

export function boundCompactSearchProductRecord(
  product: Record<string, unknown>
): Record<string, unknown> {
  const {
    description: _desc,
    shortSpecs: _specs,
    categorySlug: _cslug,
    categoryId: _cid,
    categorySlugs: _cslugs,
    categoryIds: _cids,
    categoryName: _cname,
    brand: _brand,
    condition: _cond,
    imageUrl: _imgUrl,
    imageAlt: _imgAlt,
    image: _img,
    canonicalPath: _canon,
    ...rest
  } = capScalarFields(product, MINIMAL_SEARCH_PRODUCT_LIMITS);
  const out: Record<string, unknown> = { ...rest };
  if (Array.isArray(out.variants)) {
    out.variants = (out.variants as unknown[]).slice(0, 1).map((v) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
      const {
        storage: _s,
        color: _c,
        condition: _vc,
        ...vRest
      } = capScalarFields(
        v as Record<string, unknown>,
        MINIMAL_SEARCH_VARIANT_LIMITS
      );
      return vRest;
    });
  }
  return out;
}
