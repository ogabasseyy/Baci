import { buildHostBootstrapProductSnippet } from './host-bootstrap-product-snippet';

export function buildHostBootstrapStateSnippet(): string {
  return `
const KNOWN_STOREFRONT_VIEWS = new Set(
  'home|collection|product|search|cart|editorial|not_found'.split('|')
);
${buildHostBootstrapProductSnippet()}
function extractRoutePathname(canonicalPath, fallbackPath) {
  if (typeof canonicalPath !== 'string' || canonicalPath.length === 0) {
    return typeof fallbackPath === 'string' && fallbackPath.startsWith('/') ? fallbackPath : '/';
  }
  try {
    return new URL(canonicalPath, 'https://storefront.baci.internal').pathname || '/';
  } catch {
    return canonicalPath.startsWith('/') ? canonicalPath.split(/[?#]/)[0] || '/' : '/';
  }
}

function matchesBootstrapProductTarget(p, matched, routeObj, pathname, routeScopedSingleRow) {
  if (!p || typeof p !== 'object') return false;
  const mParams = matched?.params && typeof matched.params === 'object' ? matched.params : null;
  const rParams = routeObj?.params && typeof routeObj.params === 'object' ? routeObj.params : null;
  const merged = Object.create(null);
  if (rParams) {
    for (const [k, v] of Object.entries(rParams)) {
      if (typeof v !== 'string' || v.length === 0) continue;
      if (k === 'handle' && mParams && !('handle' in mParams) && Boolean(mParams.productId || mParams.id || mParams.sku)) continue;
      merged[k] = v;
    }
  }
  if (mParams) {
    for (const [k, v] of Object.entries(mParams)) {
      if (typeof v !== 'string' || v.length === 0) continue;
      if (k in merged && merged[k] !== v) return false;
      merged[k] = v;
    }
  }
  const NON_PROD_KEYS = new Set(['variant', 'variantId', 'category', 'categoryId', 'categorySlug', 'collection', 'collectionId', 'collectionSlug', 'brand', 'condition', 'filter', 'page', 'productId', 'id', 'sku']);
  const SLUG_KEYS = new Set(['productSlug', 'product', 'itemSlug', 'slug', 'handle']);
  const hasRecognizedId = Boolean(merged.productId || merged.id || merged.sku || Array.from(SLUG_KEYS).some((sk) => Boolean(merged[sk])));
  const fallbackSlugKey = !hasRecognizedId && mParams ? Object.keys(mParams).reverse().find((k) => !NON_PROD_KEYS.has(k)) || '' : '';
  let matchedIdentity = false;
  for (const ik of ['productId', 'id']) {
    if (merged[ik]) {
      if (String(p.id || '') !== merged[ik]) return false;
      matchedIdentity = true;
    }
  }
  for (const [k, v] of Object.entries(merged)) {
    if (SLUG_KEYS.has(k) || (fallbackSlugKey && k === fallbackSlugKey)) {
      if (String(p.slug || '') !== v) return false;
      matchedIdentity = true;
    }
  }
  const wantSku = merged.sku || '';
  if (wantSku) {
    const hasOwnSku = (typeof p.sku === 'string' && p.sku.length > 0) || (Array.isArray(p.variants) && p.variants.some((v) => typeof v?.sku === 'string' && v.sku.length > 0));
    if (hasOwnSku) {
      const skuOk = p.sku === wantSku || (Array.isArray(p.variants) && p.variants.some((v) => v?.sku === wantSku));
      if (!skuOk) return false;
      matchedIdentity = true;
    } else if (typeof p.canonicalPath === 'string' && p.canonicalPath.length > 0) {
      if (p.canonicalPath !== pathname) return false;
      matchedIdentity = true;
    } else if (routeScopedSingleRow) {
      matchedIdentity = true;
    } else {
      return false;
    }
  }
  for (const vk of ['variantId', 'variant']) {
    if (merged[vk]) {
      const vVal = merged[vk];
      if (
        !Array.isArray(p.variants) ||
        !p.variants.some((v) => v && String(v.id || '') === vVal && (!wantSku || !v.sku || v.sku === wantSku))
      ) {
        return false;
      }
    }
  }
  const pCanon = typeof p.canonicalPath === 'string' && p.canonicalPath.length > 0 ? p.canonicalPath : '';
  const pCanonMatch = pCanon && RANKED_DECLARED_ROUTES.length > 0 ? matchDeclaredRoute(extractRoutePathname(pCanon, '')) : null;
  const pCanonParams = pCanonMatch?.view === 'product' && pCanonMatch.params ? pCanonMatch.params : null;
  const verifyQual = (wantVal, ownVal) => {
    if (ownVal) return ownVal.toLowerCase() === wantVal.toLowerCase();
    return (Boolean(pCanon) && pCanon === pathname) || Boolean(routeScopedSingleRow && !pCanon);
  };
  for (const ck of ['category', 'categorySlug', 'collection', 'collectionSlug']) {
    if (merged[ck]) {
      const wantLower = merged[ck].toLowerCase();
      if (Array.isArray(p.categorySlugs) && p.categorySlugs.some((s) => typeof s === 'string' && s.toLowerCase() === wantLower)) continue;
      const ownCat =
        (typeof p.categorySlug === 'string' && p.categorySlug.length > 0 && p.categorySlug !== 'catalog' ? p.categorySlug : '') ||
        pCanonParams?.category ||
        pCanonParams?.categorySlug ||
        pCanonParams?.collection ||
        pCanonParams?.collectionSlug ||
        '';
      if (!verifyQual(merged[ck], ownCat)) return false;
    }
  }
  for (const cik of ['categoryId', 'collectionId']) {
    if (merged[cik]) {
      if (Array.isArray(p.categoryIds) && p.categoryIds.some((id) => String(id || '') === merged[cik])) continue;
      const ownCid = (typeof p.categoryId === 'string' && p.categoryId) || pCanonParams?.categoryId || pCanonParams?.collectionId || '';
      if (!verifyQual(merged[cik], ownCid)) return false;
    }
  }
  if (merged.brand) {
    const ownBrand = (typeof p.brand === 'string' && p.brand) || pCanonParams?.brand || '';
    if (!verifyQual(merged.brand, ownBrand)) return false;
  }
  if (merged.condition) {
    const ownCond = (typeof p.condition === 'string' && p.condition) || pCanonParams?.condition || '';
    if (!verifyQual(merged.condition, ownCond)) return false;
  }
  if (!matchedIdentity) {
    if (pCanon && pCanon === pathname) return true;
    if (Object.keys(merged).length === 0) {
      const tail = pathname.split('/').filter(Boolean).pop() || '';
      if (tail && String(p.slug || '') === tail && !pCanon) return true;
    }
    return false;
  }
  return true;
}

function buildFacetsFromProducts(list) {
  const brandCounts = new Map();
  const condCounts = new Map();
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (typeof p.brand === 'string' && p.brand.length > 0) {
      brandCounts.set(p.brand, (brandCounts.get(p.brand) || 0) + 1);
    }
    if (typeof p.condition === 'string' && p.condition.length > 0) {
      condCounts.set(p.condition, (condCounts.get(p.condition) || 0) + 1);
    }
  }
  return {
    brands: Array.from(brandCounts, ([value, count]) => ({ value, count })),
    conditions: Array.from(condCounts, ([value, count]) => ({ value, count })),
    totalMatches: list.length,
  };
}

function deriveNextRenderProps(prevProps, routeObj, catalogObj, assetsTarget, enrichedCache) {
  const hasCanonical = typeof routeObj?.canonicalPath === 'string' && routeObj.canonicalPath.length > 0;
  const pathname = hasCanonical ? extractRoutePathname(routeObj.canonicalPath, prevProps.pathname) : prevProps.pathname || '/';
  const matched = hasCanonical && RANKED_DECLARED_ROUTES.length > 0 ? matchDeclaredRoute(pathname) : null;
  const view = hasCanonical
    ? matched && matched.view !== 'bad_request'
      ? matched.view
      : KNOWN_STOREFRONT_VIEWS.has(routeObj?.routeId)
        ? routeObj.routeId
        : RANKED_DECLARED_ROUTES.length > 0
          ? 'not_found'
          : prevProps.view
    : prevProps.view;
  const mergedParams = { ...(matched?.params || {}), ...(routeObj?.params && typeof routeObj.params === 'object' ? routeObj.params : {}) };
  const nonFilterMergedCol =
    view === 'collection'
      ? [...Object.entries(mergedParams)]
          .reverse()
          .find(([k]) => !/^(?:brand|condition|filter|page|categoryId|collectionId)$/.test(k))?.[1] || ''
      : '';
  const rawCatParam =
    mergedParams.category ||
    mergedParams.categorySlug ||
    mergedParams.collection ||
    mergedParams.collectionSlug ||
    mergedParams.department ||
    mergedParams.handle ||
    mergedParams.slug ||
    nonFilterMergedCol ||
    '';
  const fallbackCat = view === 'collection' ? rawCatParam : '';
  const prevList = Array.isArray(prevProps.products) ? prevProps.products : [];
  const prevProductsPath =
    typeof prevProps._productsPathname === 'string' && prevProps._productsPathname.length > 0
      ? prevProps._productsPathname
      : prevProps.pathname || '/';
  const hasCatalog = Array.isArray(catalogObj?.products);
  const rawCatalogRows = hasCatalog ? catalogObj.products.filter((p) => p && typeof p === 'object') : [];
  const keepSsrSubsetOnSameRoute =
    hasCatalog &&
    rawCatalogRows.length > 0 &&
    prevList.length > 0 &&
    pathname === prevProductsPath &&
    view === prevProps.view &&
    rawCatalogRows.some((p) => isUncachedNarrowBootstrapRow(p, enrichedCache));
  let products = prevList;
  let preservedSsrSubset = false;
  if (hasCatalog) {
    if (rawCatalogRows.length === 0) {
      products = [];
    } else if (keepSsrSubsetOnSameRoute) {
      const byId = new Map();
      const bySlug = new Map();
      for (let i = 0; i < rawCatalogRows.length; i++) {
        const row = rawCatalogRows[i];
        if (typeof row.id === 'string' && row.id) byId.set(row.id, row);
        if (typeof row.slug === 'string' && row.slug) bySlug.set(row.slug, row);
      }
      const matchedPrev = [];
      for (let i = 0; i < prevList.length; i++) {
        const prevItem = prevList[i];
        const liveRow = (prevItem?.id && byId.get(prevItem.id)) || (prevItem?.slug && bySlug.get(prevItem.slug)) || null;
        if (liveRow) matchedPrev.push(normalizeHostBootstrapProduct(liveRow, assetsTarget, fallbackCat, enrichedCache));
      }
      if (matchedPrev.length > 0) {
        products = matchedPrev;
        preservedSsrSubset = true;
      } else {
        products = rawCatalogRows.map((p) => normalizeHostBootstrapProduct(p, assetsTarget, fallbackCat, enrichedCache));
      }
    } else {
      products = rawCatalogRows.map((p) => normalizeHostBootstrapProduct(p, assetsTarget, fallbackCat, enrichedCache));
    }
  }
  let facets = prevProps.facets;
  if (catalogObj?.facets && Array.isArray(catalogObj.facets.brands) && Array.isArray(catalogObj.facets.conditions)) {
    facets = catalogObj.facets;
  } else if (hasCatalog) {
    if (products.length === 0) {
      facets = { brands: [], conditions: [], totalMatches: 0 };
    } else if (preservedSsrSubset && products.length === prevList.length && prevProps.facets) {
      facets = prevProps.facets;
    } else {
      const derived = buildFacetsFromProducts(products);
      const sameMembership =
        pathname === prevProductsPath &&
        products.length > 0 &&
        prevList.length === products.length &&
        products.every((p, idx) => (p.id && p.id === prevList[idx]?.id) || (p.slug && p.slug === prevList[idx]?.slug));
      facets =
        sameMembership &&
        derived.brands.length === 0 &&
        derived.conditions.length === 0 &&
        prevProps.facets &&
        (prevProps.facets.brands?.length > 0 || prevProps.facets.conditions?.length > 0)
          ? { ...prevProps.facets, totalMatches: products.length }
          : derived;
    }
  }
  let productDetail = prevProps.productDetail ?? null;
  if (view !== 'product') {
    productDetail = null;
  } else if (hasCanonical || hasCatalog) {
    const allowSingleNarrowSku = hasCatalog && products.length === 1;
    productDetail = products.find((p) => matchesBootstrapProductTarget(p, matched, routeObj, pathname, allowSingleNarrowSku)) || null;
  }
  const isIncompleteCatalog = hasCatalog
    ? Boolean(catalogObj?.incomplete)
    : Boolean(prevProps.snapshotIncomplete);
  const effectiveView =
    view === 'product' && (hasCanonical || hasCatalog) && !productDetail && !isIncompleteCatalog
      ? 'not_found'
      : view;
  let title = prevProps.title;
  const sameRouteView = pathname === prevProps.pathname && effectiveView === prevProps.view && typeof prevProps.title === 'string' && prevProps.title.length > 0;
  if ((hasCanonical || hasCatalog) && (!sameRouteView || (effectiveView === 'product' && productDetail && prevProps.title !== productDetail.name))) {
    if (effectiveView === 'product') title = productDetail ? productDetail.name : (mergedParams.productSlug || mergedParams.slug || mergedParams.handle || mergedParams.productId || mergedParams.id || mergedParams.sku || (isIncompleteCatalog ? 'Product' : 'Product Not Found'));
    else if (effectiveView === 'not_found') title = 'Page Not Found';
    else if (effectiveView === 'home') title = 'Featured Devices';
    else if (effectiveView === 'search') title = 'Search Catalog';
    else if (effectiveView === 'cart') title = 'Your Cart';
    else if (effectiveView === 'collection') title = rawCatParam || 'Collection';
    else if (effectiveView === 'editorial') title = mergedParams.pageSlug || mergedParams.pageId || mergedParams.page || mergedParams.handle || 'Editorial';
  }
  const publicDataRevision =
    typeof routeObj?.publicDataRevision === 'string' && routeObj.publicDataRevision.length > 0
      ? routeObj.publicDataRevision
      : typeof catalogObj?.revision === 'string' && catalogObj.revision.length > 0
        ? catalogObj.revision
        : prevProps.publicDataRevision || '0';
  const nextState = {
    ...prevProps,
    _productsPathname: hasCatalog ? pathname : prevProductsPath,
    view: effectiveView,
    pathname,
    title,
    products,
    facets,
    productDetail,
    publicDataRevision,
    snapshotIncomplete: isIncompleteCatalog,
    ...(routeObj ? { route: routeObj } : {}),
  };
  if (enrichedCache) rememberEnrichedProducts(enrichedCache, nextState, false);
  return nextState;
}
`;
}
