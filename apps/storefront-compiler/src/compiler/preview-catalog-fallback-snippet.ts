export function buildPreviewCatalogFallbackSnippet(): string {
  return `
function readPreviewCatalogSourceRows(initialProps, liveBootstrap, runtimeAssets, enrichedCache, targetPathname, isProductView) {
  const embedded = Array.isArray(initialProps?.previewCatalog?.products)
    ? initialProps.previewCatalog.products
    : Array.isArray(initialProps?.products)
      ? initialProps.products
      : [];
  const activeBoot =
    liveBootstrap && Array.isArray(liveBootstrap?.catalog?.products)
      ? liveBootstrap
      : typeof lastHostBootstrap !== 'undefined' && Array.isArray(lastHostBootstrap?.catalog?.products)
        ? lastHostBootstrap
        : null;
  const hostRows = activeBoot ? activeBoot.catalog.products : null;
  const out = [];
  if (hostRows) {
    const embeddedById = new Map();
    const embeddedBySlug = new Map();
    for (let i = 0; i < embedded.length; i++) {
      const er = embedded[i];
      if (!er || typeof er !== 'object') continue;
      if (typeof er.id === 'string' && er.id) embeddedById.set(er.id, er);
      if (typeof er.slug === 'string' && er.slug) embeddedBySlug.set(er.slug, er);
    }
    const seenIds = new Set();
    const seenSlugs = new Set();
    for (let i = 0; i < hostRows.length; i++) {
      const live = hostRows[i];
      if (!live || typeof live !== 'object') continue;
      if (typeof live.id === 'string' && live.id) seenIds.add(live.id);
      if (typeof live.slug === 'string' && live.slug) seenSlugs.add(live.slug);
      const emb =
        (typeof live.id === 'string' && embeddedById.get(live.id)) ||
        (typeof live.slug === 'string' && embeddedBySlug.get(live.slug)) ||
        null;
      const normalized = emb
        ? applyLiveRowOverlay(emb, live, runtimeAssets, enrichedCache, true)
        : normalizeHostBootstrapProduct(live, runtimeAssets, live.categorySlug || '', enrichedCache);
      out.push(normalized);
    }
    const hasBootRoutePath =
      typeof activeBoot?.route?.canonicalPath === 'string' && activeBoot.route.canonicalPath.length > 0;
    const bootPathname = hasBootRoutePath
      ? extractRoutePathname(activeBoot.route.canonicalPath, targetPathname || '')
      : targetPathname || '';
    const bootRouteId = typeof activeBoot?.route?.routeId === 'string' ? activeBoot.route.routeId : '';
    const sameScope = !targetPathname || bootPathname === targetPathname;
    const isExhaustiveHost = isProductView
      ? (Boolean(targetPathname) && bootPathname === targetPathname && bootRouteId === 'product') ||
        (sameScope && bootRouteId !== 'product' && hostRows.length < HOST_BOOTSTRAP_CATALOG_CAP)
      : sameScope && bootRouteId !== 'product' && hostRows.length < HOST_BOOTSTRAP_CATALOG_CAP;
    if (!isExhaustiveHost) {
      for (let i = 0; i < embedded.length; i++) {
        const raw = embedded[i];
        if (!raw || typeof raw !== 'object') continue;
        if ((typeof raw.id === 'string' && raw.id && seenIds.has(raw.id)) || (typeof raw.slug === 'string' && raw.slug && seenSlugs.has(raw.slug))) continue;
        out.push(normalizeHostBootstrapProduct(raw, runtimeAssets, raw.categorySlug || '', enrichedCache));
      }
    }
    return out;
  }
  for (let i = 0; i < embedded.length; i++) {
    const raw = embedded[i];
    if (!raw || typeof raw !== 'object') continue;
    out.push(normalizeHostBootstrapProduct(raw, runtimeAssets, raw.categorySlug || '', enrichedCache));
  }
  return out;
}

function rowMatchesCategory(r, wantSlugLower, wantId) {
  const slugs = Array.isArray(r.categorySlugs) ? r.categorySlugs : [];
  const ids = Array.isArray(r.categoryIds) ? r.categoryIds : [];
  const slugOk = !wantSlugLower || String(r.categorySlug || '').toLowerCase() === wantSlugLower || slugs.some((s) => typeof s === 'string' && s.toLowerCase() === wantSlugLower);
  const idOk = !wantId || String(r.categoryId || '') === wantId || ids.some((id) => String(id || '') === wantId);
  return slugOk && idOk;
}

function queryEmbeddedPreviewCatalog(initialProps, op, rawParam, runtimeAssets, enrichedCache, activePathname) {
  const rows = readPreviewCatalogSourceRows(initialProps, null, runtimeAssets, enrichedCache, activePathname || '', false);
  const rev = String(initialProps?.previewCatalog?.revision || initialProps?.publicDataRevision || '0');
  const catalogCats = Array.isArray(initialProps?.previewCatalog?.categories) ? initialProps.previewCatalog.categories : [];
  const isIncomplete = Boolean(initialProps?.previewCatalog?.incomplete);
  const staleErr = { status: 'error', code: 'SNAPSHOT_STALE', message: 'Preview catalog snapshot is incomplete' };
  if (op === 'collection') {
    const lower = rawParam.toLowerCase();
    const fullTotal = Math.max(rows.length, Number(initialProps?.previewCatalog?.facets?.totalMatches) || 0);
    if (lower === 'all') {
      return { status: 'ok', value: { revision: rev, handle: rawParam, products: rows, ...(isIncomplete ? { incomplete: true, totalMatches: fullTotal } : {}) } };
    }
    const knownCat = catalogCats.some(
      (c) => c && (String(c.slug || '').toLowerCase() === lower || String(c.id || '') === rawParam)
    );
    const products = rows.filter((r) => rowMatchesCategory(r, lower, '') || rowMatchesCategory(r, '', rawParam));
    if (!knownCat && products.length === 0) {
      return isIncomplete ? staleErr : { status: 'error', code: 'NOT_FOUND', message: 'Collection not found' };
    }
    return { status: 'ok', value: { revision: rev, handle: rawParam, products, ...(isIncomplete ? { incomplete: true } : {}) } };
  }
  if (op === 'product') {
    const cleaned = rawParam.replace(/^\\/+|\\/+$/g, '');
    const segs = cleaned.split('/').filter(Boolean);
    const target = segs[segs.length - 1] || '';
    const decl = segs.length >= 2 && typeof matchDeclaredRoute === 'function' ? matchDeclaredRoute('/' + cleaned) : null;
    const cat =
      decl?.view === 'product'
        ? String(decl.params?.category || decl.params?.categorySlug || decl.params?.collection || decl.params?.collectionSlug || '').toLowerCase()
        : segs.length === 2
          ? segs[0].toLowerCase()
          : '';
    const found = rows.find(
      (r) =>
        (!cat || rowMatchesCategory(r, cat, '')) &&
        (r.slug === target ||
          r.id === target ||
          r.sku === target ||
          (Array.isArray(r.variants) && r.variants.some((v) => v?.sku === target)))
    );
    if (!found) return isIncomplete ? staleErr : { status: 'error', code: 'NOT_FOUND', message: 'Product not found' };
    return { status: 'ok', value: found };
  }
  if (op === 'variants') {
    const found = rows.find((r) => r.id === rawParam || r.slug === rawParam);
    if (!found) return isIncomplete ? staleErr : { status: 'error', code: 'NOT_FOUND', message: 'Product not found' };
    const vars = Array.isArray(found.variants) ? found.variants : [];
    if (isIncomplete && vars.length === 0 && Boolean(found.requiresVariant || found.has_variants)) return staleErr;
    return { status: 'ok', value: vars };
  }
  return { status: 'error', code: 'INVALID_REQUEST', message: 'Unsupported catalog operation' };
}

function resolvePreviewRoutePayload(initialProps, fullTarget, liveBootstrap, runtimeAssets, enrichedCache) {
  let parsedUrl;
  try {
    parsedUrl = new URL(fullTarget, 'https://storefront.baci.internal');
  } catch {
    return null;
  }
  const pathname = parsedUrl.pathname || '/';
  const sp = parsedUrl.searchParams;
  const matched =
    RANKED_DECLARED_ROUTES.length > 0
      ? matchDeclaredRoute(pathname) || matchCategorizedProductAlias(pathname)
      : { view: pathname === '/' ? 'home' : 'editorial', params: {} };
  const rev = String(
    liveBootstrap?.catalog?.revision ||
      (typeof lastHostBootstrap !== 'undefined' ? lastHostBootstrap?.catalog?.revision : '') ||
      initialProps?.previewCatalog?.revision ||
      initialProps?.publicDataRevision ||
      '0'
  );
  if (!matched || matched.view === 'bad_request') {
    return {
      status: 'ok',
      value: { view: 'not_found', title: 'Page Not Found', products: [], facets: { brands: [], conditions: [], totalMatches: 0 }, productDetail: null, publicDataRevision: rev },
    };
  }
  const params = matched.params || {};
  let view = matched.view;
  const rows = readPreviewCatalogSourceRows(
    initialProps,
    liveBootstrap,
    runtimeAssets,
    enrichedCache,
    pathname,
    view === 'product'
  );
  const isIncomplete = Boolean(initialProps?.previewCatalog?.incomplete);
  const fullTotal = Math.max(rows.length, Number(initialProps?.previewCatalog?.facets?.totalMatches) || 0);
  let title = 'Storefront';
  let products = [];
  let facets = { brands: [], conditions: [], totalMatches: 0 };
  let productDetail = null;

  if (view === 'product') {
    productDetail = rows.find((p) => matchesBootstrapProductTarget(p, matched, null, pathname, rows.length === 1)) || null;
    if (!productDetail) {
      if (isIncomplete) {
        title = params.productSlug || params.slug || params.handle || params.productId || params.id || params.sku || 'Product';
      } else {
        view = 'not_found';
        title = 'Product Not Found';
      }
    } else {
      title = productDetail.name || 'Product';
    }
  } else if (view === 'cart') {
    title = 'Your Cart';
  } else if (view === 'editorial') {
    const pVals = Object.values(params);
    title = params.pageSlug || params.pageId || params.page || params.handle || pVals[pVals.length - 1] || 'Editorial';
  } else if (view === 'home') {
    products = rows.slice(0, 12);
    facets = { ...buildFacetsFromProducts(rows), totalMatches: isIncomplete ? fullTotal : rows.length };
    title = 'Featured Devices';
  } else {
    const isFilterKey = (k) => k === 'brand' || k === 'condition' || k === 'filter' || k === 'page';
    const nonFilterCol =
      view === 'collection'
        ? [...Object.entries(params)]
            .reverse()
            .find(([k]) => !isFilterKey(k) && k !== 'categoryId' && k !== 'collectionId')
        : undefined;
    const catId = params.categoryId || params.collectionId || sp.get('categoryId') || '';
    const categoryParam =
      view === 'collection'
        ? params.category ||
          params.categorySlug ||
          params.collection ||
          params.collectionSlug ||
          params.department ||
          params.handle ||
          params.slug ||
          (!catId && nonFilterCol ? nonFilterCol[1] : '')
        : params.category ||
          params.categorySlug ||
          params.collection ||
          params.collectionSlug ||
          params.department ||
          '';
    const rawCat = categoryParam || sp.get('category') || '';
    const catSlug = rawCat === 'all' ? '' : rawCat.toLowerCase();
    const brand = (params.brand || sp.get('brand') || '').toLowerCase();
    const cond = (params.condition || sp.get('condition') || '').toLowerCase();
    const fallbackSearch =
      view === 'search'
        ? Object.entries(params).find(
            ([k]) =>
              !isFilterKey(k) &&
              !/^(?:category(?:Id|Slug)?|collection(?:Id|Slug)?|department)$/.test(k)
          )?.[1] || ''
        : '';
    const rawQ =
      view === 'search'
        ? params.q ||
          params.query ||
          params.term ||
          params.search ||
          params.keyword ||
          params.filter ||
          fallbackSearch ||
          sp.get('q') ||
          ''
        : sp.get('q') || params.filter || '';
    const q = rawQ.trim().toLowerCase();
    const catalogCats = Array.isArray(initialProps?.previewCatalog?.categories) ? initialProps.previewCatalog.categories : [];
    const matchedCatEntry =
      catSlug || catId
        ? catalogCats.find(
            (c) =>
              c &&
              (!catSlug || String(c.slug || '').toLowerCase() === catSlug) &&
              (!catId || String(c.id || '') === catId)
          )
        : null;
    const catExists =
      (!catSlug && !catId) ||
      Boolean(matchedCatEntry) ||
      rows.some((r) => rowMatchesCategory(r, catSlug, catId));
    if (view === 'collection' && (catSlug || catId) && !catExists && !isIncomplete) {
      view = 'not_found';
      title = 'Category Not Found';
    } else {
      const filtered = rows.filter((r) => {
        if ((catSlug || catId) && !rowMatchesCategory(r, catSlug, catId)) return false;
        if (brand && String(r.brand || '').toLowerCase() !== brand) return false;
        if (cond && String(r.condition || '').toLowerCase() !== cond) return false;
        if (
          q &&
          ![r.name, r.slug, r.brand, r.sku, r.description, r.shortSpecs].some(
            (f) => typeof f === 'string' && f.toLowerCase().includes(q)
          )
        ) {
          return false;
        }
        return true;
      });
      const rawLimit = Number.parseInt(sp.get('limit') || '', 10);
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 48) : 24;
      const rawPage = Number.parseInt(params.page || sp.get('page') || '1', 10);
      const page = Number.isFinite(rawPage) && rawPage > 1 ? rawPage : 1;
      const start = (page - 1) * limit;
      products = filtered.slice(start, start + limit);
      const unfilteredTotal = !catSlug && !catId && !brand && !cond && !q && isIncomplete ? fullTotal : filtered.length;
      facets = { ...buildFacetsFromProducts(filtered), totalMatches: unfilteredTotal };
      title =
        view === 'search'
          ? 'Search Catalog'
          : matchedCatEntry?.name || categoryParam || catId || params.brand || params.condition || params.filter || rawCat || 'Collection';
    }
  }
  return {
    status: 'ok',
    value: { view, title, products, facets, productDetail, publicDataRevision: rev, ...(isIncomplete ? { snapshotIncomplete: true } : {}) },
  };
}
`;
}
