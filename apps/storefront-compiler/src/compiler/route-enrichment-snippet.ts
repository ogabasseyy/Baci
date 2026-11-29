export function buildRouteEnrichmentSnippet(): string {
  return `
function isDeclaredManifestAsset(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(ASSETS_MAP, id);
}

function seedInitialCatalogAssets(target, state) {
  const rows = Array.isArray(state?.products)
    ? state.productDetail
      ? [...state.products, state.productDetail]
      : state.products
    : state?.productDetail
      ? [state.productDetail]
      : [];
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

function mergeEnrichedRouteWithLiveBootstrap(enrichedValue, liveBootstrap, assetsTarget, enrichedCache) {
  const baseRows = Array.isArray(enrichedValue.products) ? enrichedValue.products : [];
  const hostRows = Array.isArray(liveBootstrap?.catalog?.products) ? liveBootstrap.catalog.products : null;
  if (!hostRows) {
    if (enrichedCache) {
      rememberEnrichedProducts(enrichedCache, {
        products: baseRows,
        productDetail: enrichedValue.productDetail ?? null,
      });
    }
    return {
      products: baseRows,
      facets: enrichedValue.facets || buildFacetsFromProducts(baseRows),
      productDetail: enrichedValue.productDetail ?? null,
      title: enrichedValue.title,
      view: enrichedValue.view,
    };
  }
  if (hostRows.length === 0) {
    const isProd = enrichedValue.view === 'product';
    return {
      products: [],
      facets: { brands: [], conditions: [], totalMatches: 0 },
      productDetail: null,
      title: isProd ? 'Product Not Found' : enrichedValue.title,
      view: isProd ? 'not_found' : enrichedValue.view,
    };
  }
  const hostById = new Map();
  const hostBySlug = new Map();
  for (let i = 0; i < hostRows.length; i++) {
    const h = hostRows[i];
    if (h && typeof h === 'object') {
      if (typeof h.id === 'string' && h.id) hostById.set(h.id, h);
      if (typeof h.slug === 'string' && h.slug) hostBySlug.set(h.slug, h);
    }
  }
  const overlayRow = (row) => {
    if (!row || typeof row !== 'object') return null;
    const live = (row.id && hostById.get(row.id)) || (row.slug && hostBySlug.get(row.slug)) || null;
    if (!live) return null;
    return normalizeHostBootstrapProduct(
      { ...row, ...live, _enrichedVariants: row.variants, priceNgn: typeof live.price === 'number' ? live.price : row.priceNgn, inStock: typeof live.available === 'boolean' ? live.available : row.inStock, brand: row.brand, condition: row.condition, shortSpecs: row.shortSpecs, sku: row.sku, categoryId: row.categoryId, imageUrl: row.imageUrl, imageAlt: row.imageAlt },
      assetsTarget,
      row.categorySlug || '',
      enrichedCache
    );
  };
  const products = baseRows.map(overlayRow).filter(Boolean);
  const productDetail = enrichedValue.productDetail ? overlayRow(enrichedValue.productDetail) : null;
  if (enrichedCache) {
    rememberEnrichedProducts(enrichedCache, { products, productDetail });
  }
  const isMissingProd = enrichedValue.view === 'product' && !productDetail;
  const facets =
    products.length === baseRows.length && enrichedValue.facets
      ? enrichedValue.facets
      : buildFacetsFromProducts(products);
  return {
    products,
    facets,
    productDetail,
    title: isMissingProd ? 'Product Not Found' : enrichedValue.title,
    view: isMissingProd ? 'not_found' : enrichedValue.view,
  };
}

async function fetchWorkerRouteEnrichment(workerOrigin, targetPathname) {
  if (!workerOrigin || typeof fetch !== 'function' || typeof targetPathname !== 'string' || !targetPathname.startsWith('/')) {
    return null;
  }
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl && typeof setTimeout === 'function' ? setTimeout(() => ctrl.abort(), 2500) : null;
  try {
    const ep = \`\${workerOrigin}/_baci/catalog?op=route&path=\${encodeURIComponent(targetPathname)}\`;
    const res = await fetch(ep, ctrl ? { headers: { accept: 'application/json' }, signal: ctrl.signal } : { headers: { accept: 'application/json' } });
    const payload = await res.json();
    if (payload && payload.status === 'ok' && payload.value && typeof payload.value === 'object') {
      return payload;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (timer !== null && typeof clearTimeout === 'function') clearTimeout(timer);
  }
}

function createRouteEnricher(initialProps, runtimeAssets, enrichedCache, getState, applyEnriched) {
  const workerOrigin = resolveWorkerCatalogOrigin(initialProps);
  let enrichedKey = typeof initialProps?.pathname === 'string' && initialProps.pathname.startsWith('/') ? initialProps.pathname : '/';
  let enrichedRevision =
    typeof initialProps?.publicDataRevision === 'string' && initialProps.publicDataRevision.length > 0
      ? initialProps.publicDataRevision
      : '0';
  let activePendingToken = '';
  let activeEnrichSeq = 0;
  let inFlightNav = null;
  const queriesByEpoch = new Map();
  const resolveEpochQuery = (targetPath, targetEpoch) => {
    if (
      inFlightNav &&
      inFlightNav.pathname === targetPath &&
      Number.isSafeInteger(targetEpoch) &&
      targetEpoch >= inFlightNav.startEpoch
    ) {
      queriesByEpoch.set(targetEpoch, { pathname: targetPath, search: inFlightNav.search });
      return inFlightNav.search;
    }
    if (Number.isSafeInteger(targetEpoch) && queriesByEpoch.has(targetEpoch)) {
      const bound = queriesByEpoch.get(targetEpoch);
      return bound && bound.pathname === targetPath ? bound.search : '';
    }
    return '';
  };
  const enrich = (targetPath, targetEpoch, liveBootstrap, explicitCanonicalPath) => {
    let querySuffix = '';
    if (
      inFlightNav &&
      inFlightNav.pathname === targetPath &&
      Number.isSafeInteger(targetEpoch) &&
      targetEpoch >= inFlightNav.startEpoch
    ) {
      querySuffix = inFlightNav.search;
      queriesByEpoch.set(targetEpoch, { pathname: targetPath, search: querySuffix });
    } else if (typeof explicitCanonicalPath === 'string' && explicitCanonicalPath.startsWith('/')) {
      try {
        const parsedCanon = new URL(explicitCanonicalPath, 'https://storefront.baci.internal');
        if (parsedCanon.pathname === targetPath) {
          querySuffix = parsedCanon.search || '';
          if (Number.isSafeInteger(targetEpoch)) {
            queriesByEpoch.set(targetEpoch, { pathname: targetPath, search: querySuffix });
          }
        }
      } catch {}
    } else {
      querySuffix = resolveEpochQuery(targetPath, targetEpoch);
    }
    const liveRev =
      typeof liveBootstrap?.catalog?.revision === 'string' && liveBootstrap.catalog.revision.length > 0
        ? liveBootstrap.catalog.revision
        : typeof liveBootstrap?.route?.publicDataRevision === 'string' && liveBootstrap.route.publicDataRevision.length > 0
          ? liveBootstrap.route.publicDataRevision
          : '';
    const revisionChanged = Boolean(liveRev && liveRev !== enrichedRevision);
    const fullTarget = targetPath + querySuffix;
    const reqToken = \`\${String(targetEpoch)}:\${liveRev || enrichedRevision}:\${fullTarget}\`;
    if (activePendingToken && activePendingToken !== reqToken) {
      activeEnrichSeq += 1;
      activePendingToken = '';
    }
    const hasUncached =
      Array.isArray(liveBootstrap?.catalog?.products) &&
      liveBootstrap.catalog.products.some((p) => isUncachedNarrowBootstrapRow(p, enrichedCache));
    if (
      !workerOrigin ||
      typeof fetch !== 'function' ||
      (fullTarget === enrichedKey && !hasUncached && !revisionChanged) ||
      (reqToken === activePendingToken && !hasUncached)
    ) {
      return false;
    }
    const reqSeq = ++activeEnrichSeq;
    activePendingToken = reqToken;
    void fetchWorkerRouteEnrichment(workerOrigin, fullTarget)
      .then((payload) => {
        if (!payload || reqSeq !== activeEnrichSeq) return;
        const cur = getState();
        if (!cur || targetEpoch < cur.epoch || cur.props?.pathname !== targetPath) return;
        if (payload.assets && typeof payload.assets === 'object' && !Array.isArray(payload.assets)) {
          for (const [aid, aurl] of Object.entries(payload.assets)) {
            if (typeof aurl === 'string' && !isDeclaredManifestAsset(aid)) runtimeAssets[aid] = aurl;
          }
        }
        const merged = mergeEnrichedRouteWithLiveBootstrap(payload.value, liveBootstrap || lastHostBootstrap, runtimeAssets, enrichedCache);
        enrichedKey = fullTarget;
        enrichedRevision =
          liveRev ||
          (typeof payload.value.publicDataRevision === 'string' && payload.value.publicDataRevision.length > 0
            ? payload.value.publicDataRevision
            : enrichedRevision);
        applyEnriched({
          ...cur.props,
          _productsPathname: targetPath,
          view: merged.view || cur.props.view,
          title: merged.title || cur.props.title,
          products: merged.products,
          facets: merged.facets,
          productDetail: merged.productDetail,
        });
      })
      .finally(() => {
        if (reqSeq === activeEnrichSeq) activePendingToken = '';
      });
    return true;
  };
  enrich.createNavHooks = (pathname, search) => ({
    onSend: () => {
      const baseEpoch = Number.isSafeInteger(hostEpoch) ? hostEpoch : Number(getState()?.epoch) || 1;
      const slot = { pathname, search: typeof search === 'string' && search.startsWith('?') ? search : '', startEpoch: baseEpoch };
      inFlightNav = slot;
      return slot;
    },
    onSettle: (slot, res) => {
      if (inFlightNav === slot) inFlightNav = null;
      if (slot && res && res.status === 'ok' && Number.isSafeInteger(res.value?.epoch)) {
        const ep = res.value.epoch;
        queriesByEpoch.set(ep, { pathname: slot.pathname, search: slot.search });
        for (const k of queriesByEpoch.keys()) {
          if (k < ep - 16) queriesByEpoch.delete(k);
        }
        const cur = getState();
        const curRev = typeof cur?.props?.publicDataRevision === 'string' && cur.props.publicDataRevision.length > 0 ? cur.props.publicDataRevision : enrichedRevision;
        const desiredKey = slot.pathname + slot.search;
        const desiredToken = \`\${String(ep)}:\${curRev}:\${desiredKey}\`;
        if (cur && cur.epoch === ep && cur.props?.pathname === slot.pathname) {
          if (activePendingToken && activePendingToken !== desiredToken) {
            activeEnrichSeq += 1;
            activePendingToken = '';
          }
          if (activePendingToken !== desiredToken && enrichedKey !== desiredKey) {
            enrich(slot.pathname, ep, null);
          }
        }
      }
    },
  });
  return enrich;
}

function scrollHashFragment(hash) {
  if (!hash || typeof hash !== 'string' || !hash.startsWith('#') || typeof setTimeout !== 'function') return;
  setTimeout(() => {
    try {
      const fid = decodeURIComponent(hash.slice(1));
      if (fid && typeof document !== 'undefined' && typeof document.getElementById === 'function') {
        document.getElementById(fid)?.scrollIntoView?.();
      }
    } catch {}
  }, 0);
}
function scrollCanonicalHash(canonicalPath) {
  if (typeof canonicalPath === 'string' && canonicalPath.includes('#')) {
    scrollHashFragment('#' + canonicalPath.split('#').slice(1).join('#'));
  }
}
`;
}
