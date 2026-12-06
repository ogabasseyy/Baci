import { buildPreviewCatalogFallbackSnippet } from './preview-catalog-fallback-snippet';

export function buildRouteEnrichmentMergeSnippet(): string {
  return `
const HOST_BOOTSTRAP_CATALOG_CAP = 100;

function isDeclaredManifestAsset(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(ASSETS_MAP, id);
}

function seedInitialCatalogAssets(target, state) {
  if (state?.previewAssets && typeof state.previewAssets === 'object' && !Array.isArray(state.previewAssets)) {
    for (const [aid, aurl] of Object.entries(state.previewAssets)) {
      if (typeof aurl === 'string' && /^(?:https?:\\/\\/|\\/(?!\\/))/i.test(aurl)) target[aid] = aurl;
    }
  }
  const baseRows = Array.isArray(state?.products)
    ? state.productDetail
      ? [...state.products, state.productDetail]
      : state.products
    : state?.productDetail
      ? [state.productDetail]
      : [];
  const rows = Array.isArray(state?.previewCatalog?.products)
    ? [...baseRows, ...state.previewCatalog.products]
    : baseRows;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r && typeof r === 'object' && typeof r.imageUrl === 'string' && r.imageUrl.length > 0) {
      const rawAid =
        r.image && typeof r.image === 'object' && typeof r.image.assetId === 'string' && r.image.assetId.length > 0
          ? r.image.assetId
          : '';
      const aid = rawAid && !isDeclaredManifestAsset(rawAid) ? rawAid : \`catalog-product-\${String(r.id || r.slug || i)}\`;
      if (!isDeclaredManifestAsset(aid)) target[aid] = r.imageUrl;
    }
  }
}

function resolveWorkerCatalogOrigin(initialProps) {
  if (initialProps && initialProps.workerOrigin === null) return '';
  if (typeof initialProps?.workerOrigin === 'string' && /^https?:\\/\\//i.test(initialProps.workerOrigin)) {
    return initialProps.workerOrigin;
  }
  if (typeof document !== 'undefined' && typeof document.baseURI === 'string' && /^https?:\\/\\//i.test(document.baseURI)) {
    try { return new URL(document.baseURI).origin; } catch {}
  }
  if (typeof window !== 'undefined' && typeof window.location?.origin === 'string' && /^https?:\\/\\//i.test(window.location.origin)) {
    return window.location.origin;
  }
  return '';
}
${buildPreviewCatalogFallbackSnippet()}

function applyLiveRowOverlay(row, live, assetsTarget, cacheToRead, preferHostAsset, allowCacheWrite = true) {
  const hostAid = live?.image && typeof live.image === 'object' && typeof live.image.assetId === 'string' ? live.image.assetId : '';
  const hostAssetUrl = hostAid && assetsTarget && typeof assetsTarget[hostAid] === 'string' ? assetsTarget[hostAid] : '';
  const keepRowCanon =
    typeof row.canonicalPath === 'string' &&
    row.canonicalPath.length > 0 &&
    typeof matchDeclaredRoute === 'function' &&
    (!live?.canonicalPath || matchDeclaredRoute(String(live.canonicalPath).split(/[?#]/)[0] || '/')?.view !== 'product');
  return normalizeHostBootstrapProduct(
    {
      ...row,
      ...live,
      ...(keepRowCanon ? { canonicalPath: row.canonicalPath } : {}),
      _enrichedVariants: row.variants,
      priceNgn: typeof live.price === 'number' ? live.price : row.priceNgn,
      inStock: typeof live.available === 'boolean' ? live.available : row.inStock,
      brand: row.brand,
      condition: row.condition,
      shortSpecs: row.shortSpecs,
      description: typeof live?.description === 'string' ? live.description : row.description,
      sku:
        typeof live?.sku === 'string' && live.sku.length > 0
          ? live.sku
          : typeof row.sku === 'string' && !(typeof live?.sku === 'string' && live.sku === '')
            ? row.sku
            : '',
      categoryId: typeof live?.categoryId === 'string' ? live.categoryId : typeof row.categoryId === 'string' ? row.categoryId : '',
      categorySlugs: Array.isArray(live?.categorySlugs)
        ? live.categorySlugs
        : Array.isArray(row.categorySlugs) &&
            typeof live?.categorySlug === 'string' &&
            live.categorySlug &&
            live.categorySlug !== 'catalog' &&
            typeof row.categorySlug === 'string' &&
            row.categorySlug &&
            row.categorySlug.toLowerCase() !== live.categorySlug.toLowerCase()
          ? row.categorySlugs.filter(
              (s) => typeof s === 'string' && s.toLowerCase() !== row.categorySlug.toLowerCase()
            )
          : row.categorySlugs,
      categoryIds: Array.isArray(live?.categoryIds)
        ? live.categoryIds
        : Array.isArray(row.categoryIds) &&
            typeof live?.categoryId === 'string' &&
            typeof row.categoryId === 'string' &&
            row.categoryId &&
            row.categoryId !== live.categoryId
          ? row.categoryIds.filter((id) => String(id || '') !== row.categoryId)
          : row.categoryIds,
      imageUrl: preferHostAsset && hostAssetUrl ? hostAssetUrl : row.imageUrl,
      imageAlt: preferHostAsset && typeof live?.image?.alt === 'string' && live.image.alt ? live.image.alt : row.imageAlt,
    },
    assetsTarget,
    row.categorySlug || '',
    cacheToRead,
    allowCacheWrite
  );
}

async function mergeEnrichedRouteWithLiveBootstrap(
  enrichedValue,
  liveBootstrap,
  assetsTarget,
  enrichedCache,
  options
) {
  const targetPathname = typeof options?.targetPathname === 'string' ? options.targetPathname : '';
  const allowCacheWrite = options?.allowCacheWrite !== false;
  const verifyHostProduct = typeof options?.verifyHostProduct === 'function' ? options.verifyHostProduct : null;
  const baseRows = Array.isArray(enrichedValue.products) ? enrichedValue.products : [];
  const effectiveAssetsTarget = allowCacheWrite ? assetsTarget : { ...(assetsTarget || {}) };
  const isIncompleteSnap = Boolean(enrichedValue.snapshotIncomplete);
  const fetchMissingHostDetail = async () => {
    if (enrichedValue.view !== 'product' || !verifyHostProduct || !targetPathname) return { detail: null, missing: false };
    const tail = targetPathname.replace(/^\\/+|\\/+$/g, '').split('/').filter(Boolean).pop() || '';
    if (!tail) return { detail: null, missing: false };
    const res = await Promise.resolve(verifyHostProduct(tail)).catch(() => null);
    if (res && res.status === 'ok' && res.value && typeof res.value === 'object') {
      return { detail: normalizeHostBootstrapProduct(res.value, effectiveAssetsTarget, res.value.categorySlug || '', enrichedCache, allowCacheWrite), missing: false };
    }
    return { detail: null, missing: Boolean(res && res.status === 'error' && res.code === 'NOT_FOUND') };
  };
  const hostRows = Array.isArray(liveBootstrap?.catalog?.products) ? liveBootstrap.catalog.products : null;
  if (!hostRows) {
    const hostLookup = !enrichedValue.productDetail ? await fetchMissingHostDetail() : { detail: null, missing: false };
    const fallbackDetail = enrichedValue.productDetail ?? hostLookup.detail;
    const confirmedHostMissing = hostLookup.missing;
    if (enrichedCache && allowCacheWrite) {
      rememberEnrichedProducts(enrichedCache, {
        products: baseRows,
        productDetail: fallbackDetail,
      });
    }
    return {
      products: baseRows,
      facets: enrichedValue.facets || buildFacetsFromProducts(baseRows),
      productDetail: fallbackDetail,
      title: fallbackDetail?.name || (confirmedHostMissing ? 'Product Not Found' : enrichedValue.title),
      view: confirmedHostMissing ? 'not_found' : enrichedValue.view,
      ...(isIncompleteSnap && !confirmedHostMissing ? { snapshotIncomplete: true } : {}),
    };
  }
  const hasBootRoutePath =
    typeof liveBootstrap?.route?.canonicalPath === 'string' && liveBootstrap.route.canonicalPath.length > 0;
  const bootPathname = hasBootRoutePath
    ? extractRoutePathname(liveBootstrap.route.canonicalPath, targetPathname)
    : targetPathname;
  const bootRouteId = typeof liveBootstrap?.route?.routeId === 'string' ? liveBootstrap.route.routeId : '';
  const sameScope = !targetPathname || bootPathname === targetPathname;
  if (sameScope && hostRows.length === 0) {
    const isProd = enrichedValue.view === 'product';
    return {
      products: [],
      facets: { brands: [], conditions: [], totalMatches: 0 },
      productDetail: null,
      title: isProd ? 'Product Not Found' : enrichedValue.title,
      view: isProd ? 'not_found' : enrichedValue.view,
    };
  }
  const isExhaustiveList = sameScope && bootRouteId !== 'product' && hostRows.length < HOST_BOOTSTRAP_CATALOG_CAP;
  const isExhaustiveDetail = sameScope && (bootRouteId === 'product' || hostRows.length < HOST_BOOTSTRAP_CATALOG_CAP);
  const hostById = new Map();
  const hostBySlug = new Map();
  for (let i = 0; i < hostRows.length; i++) {
    const h = hostRows[i];
    if (h && typeof h === 'object') {
      if (typeof h.id === 'string' && h.id) hostById.set(h.id, h);
      if (typeof h.slug === 'string' && h.slug) hostBySlug.set(h.slug, h);
    }
  }
  const verifiedBySlug = new Map();
  const resolveUncappedRow = async (row, isExhaustive) => {
    if (!row || typeof row !== 'object') return null;
    const live = (row.id && hostById.get(row.id)) || (row.slug && hostBySlug.get(row.slug)) || null;
    if (live) return applyLiveRowOverlay(row, live, effectiveAssetsTarget, enrichedCache, !allowCacheWrite, allowCacheWrite);
    if (isExhaustive) return null;
    const slug = typeof row.slug === 'string' ? row.slug.trim() : '';
    if (verifyHostProduct && slug.length > 0) {
      let checkPromise = verifiedBySlug.get(slug);
      if (!checkPromise) {
        checkPromise = Promise.resolve(verifyHostProduct(slug)).catch(() => null);
        verifiedBySlug.set(slug, checkPromise);
      }
      const res = await checkPromise;
      if (res && res.status === 'error' && res.code === 'NOT_FOUND') return null;
      if (res && res.status === 'ok' && res.value && typeof res.value === 'object') {
        return applyLiveRowOverlay(row, res.value, effectiveAssetsTarget, enrichedCache, !allowCacheWrite, allowCacheWrite);
      }
    }
    return normalizeHostBootstrapProduct(
      {
        ...row,
        sku: typeof row.sku === 'string' ? row.sku : '',
        categoryId: typeof row.categoryId === 'string' ? row.categoryId : '',
      },
      effectiveAssetsTarget,
      row.categorySlug || '',
      enrichedCache,
      allowCacheWrite
    );
  };
  const products = [];
  for (let i = 0; i < baseRows.length; i += 8) {
    const chunk = await Promise.all(baseRows.slice(i, i + 8).map((r) => resolveUncappedRow(r, isExhaustiveList)));
    for (let j = 0; j < chunk.length; j++) {
      if (chunk[j]) products.push(chunk[j]);
    }
  }
  let confirmedUncappedMissing = false;
  let productDetail = enrichedValue.productDetail
    ? await resolveUncappedRow(enrichedValue.productDetail, isExhaustiveDetail)
    : null;
  if (!productDetail && enrichedValue.view === 'product' && !isExhaustiveDetail) {
    const tail = targetPathname.replace(/^\\/+|\\/+$/g, '').split('/').filter(Boolean).pop() || '';
    const liveMatch = (tail && (hostBySlug.get(tail) || hostById.get(tail))) || null;
    if (liveMatch) {
      productDetail = normalizeHostBootstrapProduct(liveMatch, effectiveAssetsTarget, liveMatch.categorySlug || '', enrichedCache, allowCacheWrite);
    } else {
      const hostLookup = await fetchMissingHostDetail();
      productDetail = hostLookup.detail;
      confirmedUncappedMissing = hostLookup.missing;
    }
  }
  if (enrichedCache && allowCacheWrite) {
    rememberEnrichedProducts(enrichedCache, { products, productDetail });
  }
  const isMissingProd =
    enrichedValue.view === 'product' &&
    !productDetail &&
    (isExhaustiveDetail || confirmedUncappedMissing || !isIncompleteSnap);
  const facets =
    products.length === baseRows.length && enrichedValue.facets
      ? enrichedValue.facets
      : buildFacetsFromProducts(products);
  return {
    products,
    facets,
    productDetail,
    title: isMissingProd ? 'Product Not Found' : (productDetail?.name || enrichedValue.title),
    view: isMissingProd ? 'not_found' : enrichedValue.view,
    ...(isIncompleteSnap && !isExhaustiveList && !isExhaustiveDetail ? { snapshotIncomplete: true } : {}),
  };
}
`;
}
