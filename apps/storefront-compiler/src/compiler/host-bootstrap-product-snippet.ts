export function buildHostBootstrapProductSnippet(): string {
  return `
function hasOwnEnrichedCardFields(p) {
  return (
    (typeof p?.brand === 'string' && p.brand.length > 0) ||
    (typeof p?.condition === 'string' && p.condition.length > 0) ||
    (typeof p?.shortSpecs === 'string' && p.shortSpecs.length > 0)
  );
}

function isUncachedNarrowBootstrapRow(p, cache) {
  if (!p || typeof p !== 'object' || hasOwnEnrichedCardFields(p)) return false;
  const pid = typeof p.id === 'string' && p.id.length > 0 ? 'id:' + p.id : '';
  const pslug = typeof p.slug === 'string' && p.slug.length > 0 ? 'slug:' + p.slug : '';
  const cached = (pid && cache?.get(pid)) || (pslug && cache?.get(pslug)) || null;
  return !hasOwnEnrichedCardFields(cached);
}

function mergeVariantListWithCached(incomingVars, cachedVars, basePrice, productAvailOverride) {
  const prevList = Array.isArray(cachedVars) ? cachedVars.filter((v) => v && typeof v === 'object') : [];
  if (!Array.isArray(incomingVars)) {
    if (prevList.length === 0) return [];
    return prevList.map((cv) => {
      const vp =
        prevList.length === 1 && basePrice > 0
          ? basePrice
          : typeof cv.priceNgn === 'number'
            ? cv.priceNgn
            : typeof cv.price === 'number'
              ? cv.price
              : basePrice;
      const va =
        productAvailOverride === false
          ? false
          : Boolean(cv.available ?? cv.inStock);
      return {
        ...cv,
        id: String(cv.id || ''),
        ...(typeof cv.sku === 'string' && cv.sku ? { sku: cv.sku } : {}),
        label: String(cv.label || ''),
        price: vp,
        priceNgn: vp,
        available: va,
        inStock: va,
      };
    });
  }
  const rawList = incomingVars.filter((v) => v && typeof v === 'object');
  if (rawList.length === 0) return [];
  const byId = new Map();
  const bySku = new Map();
  for (let i = 0; i < prevList.length; i++) {
    const cv = prevList[i];
    if (typeof cv.id === 'string' && cv.id) byId.set(cv.id, cv);
    if (typeof cv.sku === 'string' && cv.sku) bySku.set(cv.sku, cv);
  }
  return rawList.map((v) => {
    const vid = String(v.id || '');
    const vsku = typeof v.sku === 'string' && v.sku ? v.sku : '';
    const cv = (vid && byId.get(vid)) || (vsku && bySku.get(vsku)) || null;
    const vp =
      typeof v.priceNgn === 'number'
        ? v.priceNgn
        : typeof v.price === 'number'
          ? v.price
          : typeof cv?.priceNgn === 'number'
            ? cv.priceNgn
            : typeof cv?.price === 'number'
              ? cv.price
              : basePrice;
    const va =
      typeof v.available === 'boolean'
        ? v.available
        : typeof v.inStock === 'boolean'
          ? v.inStock
          : productAvailOverride === false
            ? false
            : Boolean(cv?.available ?? cv?.inStock);
    const mergedSku = vsku || (typeof cv?.sku === 'string' ? cv.sku : '');
    const mergedStorage =
      typeof v.storage === 'string' && v.storage
        ? v.storage
        : typeof cv?.storage === 'string' && cv.storage
          ? cv.storage
          : '';
    const mergedColor =
      typeof v.color === 'string' && v.color
        ? v.color
        : typeof cv?.color === 'string' && cv.color
          ? cv.color
          : '';
    return {
      ...(cv || {}),
      ...v,
      id: vid,
      ...(mergedSku ? { sku: mergedSku } : {}),
      ...(mergedStorage ? { storage: mergedStorage } : {}),
      ...(mergedColor ? { color: mergedColor } : {}),
      label: typeof v.label === 'string' && v.label.length > 0 ? v.label : String(cv?.label || ''),
      price: vp,
      priceNgn: vp,
      available: va,
      inStock: va,
    };
  });
}

function rememberEnrichedProducts(cache, state) {
  const rows = Array.isArray(state?.products)
    ? state.productDetail
      ? [...state.products, state.productDetail]
      : state.products
    : state?.productDetail
      ? [state.productDetail]
      : [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r !== 'object') continue;
    const prev =
      (typeof r.id === 'string' && cache.get('id:' + r.id)) ||
      (typeof r.slug === 'string' && cache.get('slug:' + r.slug)) ||
      (typeof r.sku === 'string' && cache.get('sku:' + r.sku)) ||
      {};
    const basePrice = typeof r.priceNgn === 'number' ? r.priceNgn : typeof r.price === 'number' ? r.price : 0;
    const availOverride = typeof r.available === 'boolean' ? r.available : typeof r.inStock === 'boolean' ? r.inStock : undefined;
    const mergedVars = mergeVariantListWithCached(r.variants, prev.variants, basePrice, availOverride);
    const activeSkus = new Set();
    const merged = {
      brand: typeof r.brand === 'string' && r.brand.length > 0 ? r.brand : prev.brand || '',
      condition: typeof r.condition === 'string' && r.condition.length > 0 ? r.condition : prev.condition || '',
      shortSpecs: typeof r.shortSpecs === 'string' && r.shortSpecs.length > 0 ? r.shortSpecs : prev.shortSpecs || '',
      sku: typeof r.sku === 'string' && r.sku.length > 0 ? r.sku : prev.sku || '',
      categorySlug: typeof r.categorySlug === 'string' && r.categorySlug.length > 0 ? r.categorySlug : prev.categorySlug || '',
      categoryId: typeof r.categoryId === 'string' && r.categoryId.length > 0 ? r.categoryId : prev.categoryId || '',
      imageUrl: typeof r.imageUrl === 'string' && r.imageUrl.length > 0 ? r.imageUrl : prev.imageUrl || '',
      imageAlt: typeof r.imageAlt === 'string' && r.imageAlt.length > 0 ? r.imageAlt : prev.imageAlt || '',
      requiresVariant:
        typeof r.requiresVariant === 'boolean'
          ? r.requiresVariant
          : Array.isArray(r.variants)
            ? mergedVars.length > 0
            : prev.requiresVariant,
      variants: mergedVars,
    };
    if (merged.sku) activeSkus.add(merged.sku);
    for (let j = 0; j < mergedVars.length; j++) {
      const v = mergedVars[j];
      if (typeof v?.sku === 'string' && v.sku) activeSkus.add(v.sku);
    }
    if (Array.isArray(prev.variants)) {
      for (let j = 0; j < prev.variants.length; j++) {
        const oldSku = prev.variants[j]?.sku;
        if (typeof oldSku === 'string' && oldSku && !activeSkus.has(oldSku) && cache.get('sku:' + oldSku) === prev) {
          cache.delete('sku:' + oldSku);
        }
      }
    }
    if (typeof r.id === 'string' && r.id.length > 0) cache.set('id:' + r.id, merged);
    if (typeof r.slug === 'string' && r.slug.length > 0) cache.set('slug:' + r.slug, merged);
    for (const skuKey of activeSkus) cache.set('sku:' + skuKey, merged);
  }
}

function normalizeHostBootstrapProduct(p, assetsTarget, fallbackCategory, enrichedCache) {
  const pid = String(p.id || '');
  const pslug = String(p.slug || '');
  const psku = typeof p.sku === 'string' ? p.sku : '';
  const existing = (pid && enrichedCache?.get('id:' + pid)) || (pslug && enrichedCache?.get('slug:' + pslug)) || (psku && enrichedCache?.get('sku:' + psku)) || null;
  const basePrice = typeof p.priceNgn === 'number' ? p.priceNgn : typeof p.price === 'number' ? p.price : 0;
  const explicitAvail = typeof p.available === 'boolean' ? p.available : typeof p.inStock === 'boolean' ? p.inStock : undefined;
  const cachedVars =
    Array.isArray(p._enrichedVariants) && p._enrichedVariants.length > 0
      ? p._enrichedVariants
      : existing?.variants;
  const variants = mergeVariantListWithCached(p.variants, cachedVars, basePrice, explicitAvail);
  const avail = explicitAvail !== undefined ? explicitAvail : variants.some((v) => v.available);
  const rawAid = p.image && typeof p.image === 'object' && typeof p.image.assetId === 'string' ? p.image.assetId : '';
  const isDeclared =
    Boolean(rawAid) &&
    typeof ASSETS_MAP === 'object' &&
    ASSETS_MAP !== null &&
    Object.prototype.hasOwnProperty.call(ASSETS_MAP, rawAid);
  const hasImgUrl = typeof p.imageUrl === 'string' && p.imageUrl.length > 0;
  const aid = isDeclared && hasImgUrl ? '' : rawAid;
  const selectedAid = hasImgUrl ? aid || \`catalog-product-\${pid || pslug || 'item'}\` : aid;
  if (hasImgUrl) {
    if (!(typeof ASSETS_MAP === 'object' && ASSETS_MAP !== null && Object.prototype.hasOwnProperty.call(ASSETS_MAP, selectedAid))) {
      assetsTarget[selectedAid] = p.imageUrl;
    }
  }
  const resolvedImg =
    hasImgUrl
      ? p.imageUrl
      : aid && typeof assetsTarget[aid] === 'string'
        ? assetsTarget[aid]
        : existing?.imageUrl || '';
  const resolvedImageAlt =
    typeof p.imageAlt === 'string' && p.imageAlt.length > 0
      ? p.imageAlt
      : typeof p.image?.alt === 'string' && p.image.alt.length > 0
        ? p.image.alt
        : existing?.imageAlt || String(p.name || '');
  const resolvedImage =
    p.image && typeof p.image === 'object' && !Array.isArray(p.image)
      ? selectedAid
        ? {
            ...p.image,
            assetId: selectedAid,
            alt: typeof p.image.alt === 'string' && p.image.alt.length > 0 ? p.image.alt : resolvedImageAlt,
          }
        : p.image
      : selectedAid
        ? { assetId: selectedAid, alt: resolvedImageAlt }
        : null;
  const canonSegs = typeof p.canonicalPath === 'string' ? p.canonicalPath.split('/').filter(Boolean) : [];
  const canonMatch =
    typeof p.canonicalPath === 'string' &&
    p.canonicalPath.startsWith('/') &&
    typeof RANKED_DECLARED_ROUTES !== 'undefined' &&
    Array.isArray(RANKED_DECLARED_ROUTES) &&
    RANKED_DECLARED_ROUTES.length > 0 &&
    typeof matchDeclaredRoute === 'function'
      ? matchDeclaredRoute(p.canonicalPath.split(/[?#]/)[0] || '/')
      : null;
  const declaredCanonCat =
    canonMatch?.view === 'product' && canonMatch.params
      ? canonMatch.params.category || canonMatch.params.categorySlug || canonMatch.params.collection || canonMatch.params.collectionSlug || ''
      : '';
  const derivedCanonCat =
    declaredCanonCat ||
    ((typeof RANKED_DECLARED_ROUTES === 'undefined' || !Array.isArray(RANKED_DECLARED_ROUTES) || RANKED_DECLARED_ROUTES.length === 0) &&
    canonSegs.length === 2 &&
    canonSegs[1] === pslug &&
    !/^(products?|items?|p)$/i.test(canonSegs[0])
      ? canonSegs[0]
      : '');
  const cachedCat =
    typeof existing?.categorySlug === 'string' && existing.categorySlug.length > 0 && existing.categorySlug !== 'catalog'
      ? existing.categorySlug
      : '';
  const categorySlug =
    typeof p.categorySlug === 'string' && p.categorySlug.length > 0 && p.categorySlug !== 'catalog'
      ? p.categorySlug
      : derivedCanonCat || cachedCat || fallbackCategory || 'catalog';
  const categoryId =
    typeof p.categoryId === 'string' && p.categoryId.length > 0
      ? p.categoryId
      : existing?.categoryId || '';
  return {
    id: pid,
    slug: pslug,
    ...(psku || existing?.sku ? { sku: psku || existing.sku } : {}),
    name: String(p.name || ''),
    categorySlug,
    ...(categoryId ? { categoryId } : {}),
    brand: typeof p.brand === 'string' && p.brand.length > 0 ? p.brand : existing?.brand || '',
    condition: typeof p.condition === 'string' && p.condition.length > 0 ? p.condition : existing?.condition || '',
    price: basePrice,
    priceNgn: basePrice,
    currency: typeof p.currency === 'string' ? p.currency : 'NGN',
    available: avail,
    inStock: avail,
    imageUrl: resolvedImg,
    imageAlt: resolvedImageAlt,
    shortSpecs: typeof p.shortSpecs === 'string' && p.shortSpecs.length > 0 ? p.shortSpecs : existing?.shortSpecs || '',
    ...(typeof p.canonicalPath === 'string' ? { canonicalPath: p.canonicalPath } : {}),
    requiresVariant:
      typeof p.requiresVariant === 'boolean'
        ? p.requiresVariant
        : typeof p.has_variants === 'boolean'
          ? p.has_variants
          : Array.isArray(p.variants)
            ? variants.length > 0
            : Boolean(existing?.requiresVariant),
    image: resolvedImage,
    variants,
  };
}
`;
}
