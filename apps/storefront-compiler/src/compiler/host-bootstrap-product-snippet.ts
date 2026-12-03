export function buildHostBootstrapProductSnippet(): string {
  return `
function hasOwnEnrichedCardFields(p) {
  return p?._enriched === true || Boolean((typeof p?.brand === 'string' && p.brand) || (typeof p?.condition === 'string' && p.condition) || (typeof p?.shortSpecs === 'string' && p.shortSpecs));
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
    const mergedStorage = typeof v.storage === 'string' && v.storage ? v.storage : typeof cv?.storage === 'string' && cv.storage ? cv.storage : '';
    const mergedColor = typeof v.color === 'string' && v.color ? v.color : typeof cv?.color === 'string' && cv.color ? cv.color : '';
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

function rememberEnrichedProducts(cache, state, isWorkerAuthoritative = true) {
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
      null;
    if (!isWorkerAuthoritative && !prev) continue;
    const base = prev || {};
    const basePrice = typeof r.priceNgn === 'number' ? r.priceNgn : typeof r.price === 'number' ? r.price : 0;
    const availOverride = typeof r.available === 'boolean' ? r.available : typeof r.inStock === 'boolean' ? r.inStock : undefined;
    const mergedVars = mergeVariantListWithCached(r.variants, base.variants, basePrice, availOverride);
    const activeSkus = new Set();
    const nextSku =
      typeof r.sku === 'string'
        ? r.sku
        : isWorkerAuthoritative && ('brand' in r || 'shortSpecs' in r || 'condition' in r)
          ? ''
          : base.sku || '';
    const nextCatId =
      typeof r.categoryId === 'string'
        ? r.categoryId
        : isWorkerAuthoritative && ('brand' in r || 'shortSpecs' in r || 'condition' in r)
          ? ''
          : base.categoryId || '';
    const merged = {
      _enriched: Boolean(isWorkerAuthoritative || base._enriched),
      brand: typeof r.brand === 'string' ? r.brand : base.brand || '',
      condition: typeof r.condition === 'string' ? r.condition : base.condition || '',
      shortSpecs: typeof r.shortSpecs === 'string' ? r.shortSpecs : base.shortSpecs || '',
      description: typeof r.description === 'string' ? r.description : base.description || '',
      sku: nextSku,
      categorySlug:
        typeof r.categorySlug === 'string' && (r.categorySlug !== 'catalog' || !base.categorySlug)
          ? r.categorySlug
          : base.categorySlug || '',
      categoryId: nextCatId,
      categorySlugs: Array.isArray(r.categorySlugs) ? r.categorySlugs : Array.isArray(base.categorySlugs) ? base.categorySlugs.filter((s) => typeof s === 'string' && (!(typeof r.categorySlug === 'string' && r.categorySlug && r.categorySlug !== 'catalog' && base.categorySlug && base.categorySlug.toLowerCase() !== r.categorySlug.toLowerCase()) || s.toLowerCase() !== base.categorySlug.toLowerCase())) : undefined,
      categoryIds: Array.isArray(r.categoryIds) ? r.categoryIds : Array.isArray(base.categoryIds) ? base.categoryIds.filter((id) => typeof id === 'string' && (!(typeof r.categoryId === 'string' && base.categoryId && base.categoryId !== r.categoryId) || id !== base.categoryId)) : undefined,
      imageUrl: typeof r.imageUrl === 'string' ? r.imageUrl : base.imageUrl || '',
      imageAlt: typeof r.imageAlt === 'string' ? r.imageAlt : base.imageAlt || '',
      requiresVariant: typeof r.requiresVariant === 'boolean' ? r.requiresVariant : Array.isArray(r.variants) ? mergedVars.length > 0 : base.requiresVariant,
      variants: mergedVars,
    };
    if (merged.sku) activeSkus.add(merged.sku);
    for (let j = 0; j < mergedVars.length; j++) {
      const v = mergedVars[j];
      if (typeof v?.sku === 'string' && v.sku) activeSkus.add(v.sku);
    }
    if (typeof base.sku === 'string' && base.sku && !activeSkus.has(base.sku) && cache.get('sku:' + base.sku) === prev) {
      cache.delete('sku:' + base.sku);
    }
    if (Array.isArray(base.variants)) {
      for (let j = 0; j < base.variants.length; j++) {
        const oldSku = base.variants[j]?.sku;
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

function normalizeHostBootstrapProduct(p, assetsTarget, fallbackCategory, enrichedCache, allowCacheWrite = true) {
  const pid = String(p.id || '');
  const pslug = String(p.slug || '');
  const hasExplicitSku = typeof p.sku === 'string';
  const psku = hasExplicitSku ? p.sku : '';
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
  const isAssetDeclared = (id) => Boolean(id) && typeof ASSETS_MAP === 'object' && ASSETS_MAP !== null && Object.prototype.hasOwnProperty.call(ASSETS_MAP, id);
  const hasExplicitImgUrl = typeof p.imageUrl === 'string';
  const hasImgUrl = hasExplicitImgUrl && p.imageUrl.length > 0;
  const aid = isAssetDeclared(rawAid) && hasImgUrl ? '' : rawAid;
  const candidateCatAid = \`catalog-product-\${pid || pslug || 'item'}\`;
  const selectedAid = hasImgUrl ? aid || (isAssetDeclared(candidateCatAid) ? \`catalog:product:\${pid || pslug || 'item'}\` : candidateCatAid) : aid;
  if (hasImgUrl && !isAssetDeclared(selectedAid)) assetsTarget[selectedAid] = p.imageUrl;
  const resolvedImg = hasExplicitImgUrl ? p.imageUrl : aid && typeof assetsTarget[aid] === 'string' ? assetsTarget[aid] : existing?.imageUrl || '';
  const resolvedImageAlt =
    typeof p.imageAlt === 'string' && p.imageAlt.length > 0
      ? p.imageAlt
      : typeof p.image?.alt === 'string' && p.image.alt.length > 0
        ? p.image.alt
        : !hasExplicitImgUrl && existing?.imageAlt
          ? existing.imageAlt
          : String(p.name || '');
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
  const hasExplicitCatSlug = typeof p.categorySlug === 'string' && p.categorySlug.length > 0 && p.categorySlug !== 'catalog';
  const categorySlug = hasExplicitCatSlug ? p.categorySlug : derivedCanonCat || cachedCat || fallbackCategory || 'catalog';
  const stalePrimSlug = hasExplicitCatSlug && cachedCat && cachedCat.toLowerCase() !== p.categorySlug.toLowerCase() ? cachedCat.toLowerCase() : '';
  const hasExplicitCatId = typeof p.categoryId === 'string';
  const prevCatId = typeof existing?.categoryId === 'string' ? existing.categoryId : '';
  const categoryId = hasExplicitCatId ? p.categoryId : prevCatId;
  const stalePrimId = hasExplicitCatId && prevCatId && prevCatId !== p.categoryId ? prevCatId : '';
  const rawCatSlugs = Array.isArray(p.categorySlugs) ? p.categorySlugs : Array.isArray(existing?.categorySlugs) ? existing.categorySlugs.filter((s) => typeof s === 'string' && s.toLowerCase() !== stalePrimSlug) : [];
  const categorySlugs = Array.from(new Set([...(categorySlug && categorySlug !== 'catalog' ? [categorySlug] : []), ...rawCatSlugs.filter((s) => typeof s === 'string' && s && s !== 'catalog')]));
  const rawCatIds = Array.isArray(p.categoryIds) ? p.categoryIds : Array.isArray(existing?.categoryIds) ? existing.categoryIds.filter((id) => typeof id === 'string' && id !== stalePrimId) : [];
  const categoryIds = Array.from(new Set([...(categoryId ? [categoryId] : []), ...rawCatIds.filter((id) => typeof id === 'string' && id)]));
  const resolvedSku = hasExplicitSku ? psku : existing?.sku || '';
  if (existing && allowCacheWrite !== false) {
    if (hasExplicitSku && !psku && existing.sku) {
      if (enrichedCache?.get('sku:' + existing.sku) === existing) enrichedCache.delete('sku:' + existing.sku);
      existing.sku = '';
    }
    if (stalePrimId) {
      existing.categoryId = p.categoryId;
      existing.categoryIds = categoryIds;
    }
    if (stalePrimSlug) {
      existing.categorySlug = p.categorySlug;
      existing.categorySlugs = categorySlugs;
    }
  }
  const resolvedDesc = typeof p.description === 'string' ? p.description : existing?.description || '';
  return {
    id: pid,
    slug: pslug,
    ...(resolvedSku ? { sku: resolvedSku } : {}),
    name: String(p.name || ''),
    categorySlug,
    ...(categoryId ? { categoryId } : {}),
    ...(categorySlugs.length > 0 ? { categorySlugs } : {}),
    ...(categoryIds.length > 0 ? { categoryIds } : {}),
    brand: typeof p.brand === 'string' ? p.brand : existing?.brand || '',
    condition: typeof p.condition === 'string' ? p.condition : existing?.condition || '',
    price: basePrice,
    priceNgn: basePrice,
    currency: typeof p.currency === 'string' ? p.currency : 'NGN',
    available: avail,
    inStock: avail,
    imageUrl: resolvedImg,
    imageAlt: resolvedImageAlt,
    shortSpecs: typeof p.shortSpecs === 'string' ? p.shortSpecs : existing?.shortSpecs || '',
    ...(resolvedDesc ? { description: resolvedDesc } : {}),
    ...(typeof p.canonicalPath === 'string' ? { canonicalPath: p.canonicalPath } : {}),
    requiresVariant: typeof p.requiresVariant === 'boolean' ? p.requiresVariant : typeof p.has_variants === 'boolean' ? p.has_variants : Array.isArray(p.variants) ? variants.length > 0 : Boolean(existing?.requiresVariant),
    image: resolvedImage,
    variants,
  };
}
`;
}
