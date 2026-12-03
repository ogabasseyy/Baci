export function buildSsrCatalogProjectionSnippet(): string {
  return `
function allocateCatalogProductImageRef(p, baseAssets, targetAssets) {
  const map = baseAssets || (typeof ASSETS_MAP === 'object' && ASSETS_MAP !== null ? ASSETS_MAP : null);
  const isDecl = (id) => Boolean(map && typeof id === 'string' && Object.prototype.hasOwnProperty.call(map, id));
  const isConflict = (id, url) =>
    isDecl(id) ||
    Boolean(targetAssets && Object.prototype.hasOwnProperty.call(targetAssets, id) && targetAssets[id] !== url);
  const rawImgAid =
    p.image && typeof p.image === 'object' && !Array.isArray(p.image) && typeof p.image.assetId === 'string' && p.image.assetId.length > 0
      ? p.image.assetId
      : '';
  const hasImgUrl = typeof p.imageUrl === 'string' && p.imageUrl.length > 0;
  let selectedAid = '';
  if (rawImgAid && (!hasImgUrl || !isConflict(rawImgAid, p.imageUrl))) {
    selectedAid = rawImgAid;
  } else if (hasImgUrl) {
    const key = String(p.id || p.slug || 'item');
    const primary = \`catalog-product-\${key}\`;
    if (!isConflict(primary, p.imageUrl)) {
      selectedAid = primary;
    } else {
      let n = 1;
      let candidate = \`catalog:product:\${key}\`;
      while (isConflict(candidate, p.imageUrl)) {
        n += 1;
        candidate = \`catalog:product:\${key}#\${n}\`;
      }
      selectedAid = candidate;
    }
  }
  if (!selectedAid) return null;
  if (targetAssets && hasImgUrl && !isDecl(selectedAid)) {
    targetAssets[selectedAid] = p.imageUrl;
  }
  const alt =
    p.image && typeof p.image === 'object' && !Array.isArray(p.image) && typeof p.image.alt === 'string' && p.image.alt.length > 0
      ? p.image.alt
      : typeof p.imageAlt === 'string' && p.imageAlt.length > 0
        ? p.imageAlt
        : p.name;
  return { assetId: selectedAid, alt };
}

function normalizeSsrCatalogProduct(p, targetAssets) {
  const safeTarget = targetAssets && typeof targetAssets === 'object' && !Array.isArray(targetAssets) ? targetAssets : null;
  const rawVars = Array.isArray(p.variants) ? p.variants : [];
  const variants = rawVars.map((v) => {
    const vPrice = isFiniteNumber(v.priceNgn) ? v.priceNgn : v.price;
    const vAvail = typeof v.available === 'boolean' ? v.available : v.inStock === true;
    return {
      id: v.id,
      ...(typeof v.sku === 'string' && v.sku.length > 0 ? { sku: v.sku } : {}),
      label: v.label,
      ...(typeof v.storage === 'string' ? { storage: v.storage } : {}),
      ...(typeof v.color === 'string' ? { color: v.color } : {}),
      priceNgn: vPrice,
      price: isFiniteNumber(v.price) ? v.price : vPrice,
      inStock: vAvail,
      available: vAvail,
    };
  });
  const pPrice = isFiniteNumber(p.priceNgn) ? p.priceNgn : p.price;
  const pAvail =
    typeof p.available === 'boolean'
      ? p.available
      : typeof p.inStock === 'boolean'
        ? p.inStock
        : variants.some((v) => v.available);
  const safeImg = allocateCatalogProductImageRef(p, null, safeTarget) || undefined;
  const canonPath =
    typeof resolveProductCanonicalPath === 'function'
      ? resolveProductCanonicalPath(p)
      : typeof p.canonicalPath === 'string'
        ? p.canonicalPath
        : undefined;
  return {
    id: p.id,
    slug: p.slug,
    ...(typeof p.sku === 'string' && p.sku.length > 0 ? { sku: p.sku } : {}),
    name: p.name,
    categorySlug: typeof p.categorySlug === 'string' ? p.categorySlug : '',
    ...(typeof p.categoryId === 'string' && p.categoryId.length > 0 ? { categoryId: p.categoryId } : {}),
    ...(Array.isArray(p.categorySlugs) ? { categorySlugs: p.categorySlugs.filter((s) => typeof s === 'string' && s.length > 0) } : {}),
    ...(Array.isArray(p.categoryIds) ? { categoryIds: p.categoryIds.filter((id) => typeof id === 'string' && id.length > 0) } : {}),
    ...(typeof p.categoryName === 'string' ? { categoryName: p.categoryName } : {}),
    brand: typeof p.brand === 'string' ? p.brand : '',
    condition: typeof p.condition === 'string' ? p.condition : '',
    priceNgn: pPrice,
    price: isFiniteNumber(p.price) ? p.price : pPrice,
    currency: typeof p.currency === 'string' && /^[A-Z]{3}$/.test(p.currency) ? p.currency : 'NGN',
    inStock: pAvail,
    available: pAvail,
    requiresVariant: typeof p.requiresVariant === 'boolean' ? p.requiresVariant : Boolean(p.has_variants) || variants.length > 0,
    ...(typeof p.has_variants === 'boolean' ? { has_variants: p.has_variants } : {}),
    imageUrl: typeof p.imageUrl === 'string' ? p.imageUrl : '',
    imageAlt: typeof p.imageAlt === 'string' && p.imageAlt.length > 0 ? p.imageAlt : p.name,
    ...(safeImg ? { image: safeImg } : {}),
    shortSpecs: typeof p.shortSpecs === 'string' ? p.shortSpecs : '',
    ...(typeof canonPath === 'string' ? { canonicalPath: canonPath } : {}),
    variants,
  };
}

function normalizeSsrCatalogFacets(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return EMPTY_FACETS;
  return {
    brands: Array.isArray(f.brands) ? f.brands.map((b) => ({ value: b.value, count: b.count })) : [],
    conditions: Array.isArray(f.conditions) ? f.conditions.map((c) => ({ value: c.value, count: c.count })) : [],
    totalMatches: isFiniteNumber(f.totalMatches) ? f.totalMatches : 0,
  };
}
`;
}
