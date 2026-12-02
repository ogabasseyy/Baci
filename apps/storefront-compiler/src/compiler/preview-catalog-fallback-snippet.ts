export function buildPreviewCatalogFallbackSnippet(): string {
  return `
function readPreviewCatalogSourceRows(initialProps, liveBootstrap, runtimeAssets, enrichedCache) {
  const embedded = Array.isArray(initialProps?.previewCatalog?.products)
    ? initialProps.previewCatalog.products
    : Array.isArray(initialProps?.products)
      ? initialProps.products
      : [];
  const hostRows = Array.isArray(liveBootstrap?.catalog?.products)
    ? liveBootstrap.catalog.products
    : typeof lastHostBootstrap !== 'undefined' && Array.isArray(lastHostBootstrap?.catalog?.products)
      ? lastHostBootstrap.catalog.products
      : null;
  const out = [];
  if (hostRows) {
    const embeddedById = new Map();
    for (let i = 0; i < embedded.length; i++) {
      const er = embedded[i];
      if (er && typeof er.id === 'string' && er.id) embeddedById.set(er.id, er);
    }
    for (let i = 0; i < hostRows.length; i++) {
      const live = hostRows[i];
      if (!live || typeof live !== 'object') continue;
      const emb = typeof live.id === 'string' && embeddedById.has(live.id) ? embeddedById.get(live.id) : null;
      const normalized = emb
        ? applyLiveRowOverlay(emb, live, runtimeAssets, enrichedCache, true)
        : normalizeHostBootstrapProduct(live, runtimeAssets, live.categorySlug || '', enrichedCache);
      out.push(normalized);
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

function queryEmbeddedPreviewCatalog(initialProps, op, rawParam, runtimeAssets, enrichedCache) {
  const rows = readPreviewCatalogSourceRows(initialProps, null, runtimeAssets, enrichedCache);
  const rev = String(initialProps?.previewCatalog?.revision || initialProps?.publicDataRevision || '0');
  if (op === 'collection') {
    const hasCatMeta = rows.some((r) => Boolean(r.categorySlug || r.categoryId));
    const lower = rawParam.toLowerCase();
    const products =
      rawParam === 'all' || !hasCatMeta
        ? rows
        : rows.filter(
            (r) =>
              String(r.categorySlug || '').toLowerCase() === lower ||
              String(r.categoryId || '') === rawParam
          );
    return { status: 'ok', value: { revision: rev, handle: rawParam, products } };
  }
  if (op === 'product') {
    const cleaned = rawParam.replace(/^\\/+|\\/+$/g, '');
    const segs = cleaned.split('/').filter(Boolean);
    const target = segs[segs.length - 1] || '';
    const cat = segs.length === 2 ? segs[0].toLowerCase() : '';
    const found = rows.find(
      (r) =>
        (!cat || !r.categorySlug || String(r.categorySlug).toLowerCase() === cat) &&
        (r.slug === target ||
          r.id === target ||
          r.sku === target ||
          (Array.isArray(r.variants) && r.variants.some((v) => v?.sku === target)))
    );
    if (!found) return { status: 'error', code: 'NOT_FOUND', message: 'Product not found' };
    return { status: 'ok', value: found };
  }
  if (op === 'variants') {
    const found = rows.find((r) => r.id === rawParam || r.slug === rawParam);
    if (!found) return { status: 'error', code: 'NOT_FOUND', message: 'Product not found' };
    return { status: 'ok', value: Array.isArray(found.variants) ? found.variants : [] };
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
  const rows = readPreviewCatalogSourceRows(initialProps, liveBootstrap, runtimeAssets, enrichedCache);
  const params = matched.params || {};
  let view = matched.view;
  let title = 'Storefront';
  let products = [];
  let facets = { brands: [], conditions: [], totalMatches: 0 };
  let productDetail = null;

  if (view === 'product') {
    productDetail = rows.find((p) => matchesBootstrapProductTarget(p, matched, null, pathname, rows.length === 1)) || null;
    if (!productDetail) {
      view = 'not_found';
      title = 'Product Not Found';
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
    facets = { ...buildFacetsFromProducts(rows), totalMatches: rows.length };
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
    const hasCatMeta = rows.some((r) => Boolean(r.categorySlug || r.categoryId));
    const catExists =
      !hasCatMeta ||
      (!catSlug && !catId) ||
      rows.some(
        (r) =>
          (!catSlug || String(r.categorySlug || '').toLowerCase() === catSlug) &&
          (!catId || String(r.categoryId || '') === catId)
      );
    if (view === 'collection' && (catSlug || catId) && !catExists) {
      view = 'not_found';
      title = 'Category Not Found';
    } else {
      const filtered = rows.filter((r) => {
        if (catSlug && hasCatMeta && String(r.categorySlug || '').toLowerCase() !== catSlug) return false;
        if (catId && hasCatMeta && String(r.categoryId || '') !== catId) return false;
        if (brand && String(r.brand || '').toLowerCase() !== brand) return false;
        if (cond && String(r.condition || '').toLowerCase() !== cond) return false;
        if (q) {
          const hay = [r.name, r.slug, r.brand, r.sku, r.shortSpecs].filter(Boolean).join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      const rawLimit = Number.parseInt(sp.get('limit') || '', 10);
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 48) : 24;
      const rawPage = Number.parseInt(params.page || sp.get('page') || '1', 10);
      const page = Number.isFinite(rawPage) && rawPage > 1 ? rawPage : 1;
      const start = (page - 1) * limit;
      products = filtered.slice(start, start + limit);
      facets = { ...buildFacetsFromProducts(filtered), totalMatches: filtered.length };
      title =
        view === 'search'
          ? 'Search Catalog'
          : categoryParam || catId || params.brand || params.condition || params.filter || rawCat || 'Collection';
    }
  }
  return {
    status: 'ok',
    value: { view, title, products, facets, productDetail, publicDataRevision: rev },
  };
}
`;
}
