import { NON_PRODUCT_IDENTIFIER_PARAMS } from '../schemas/origin-schemas';

export function buildRouteCatalogLoaderSnippet(): string {
  return `
const NON_PRODUCT_PARAM_SET = new Set(${JSON.stringify(Array.from(NON_PRODUCT_IDENTIFIER_PARAMS))});

function isFilterOnlyRouteParam(key) {
  return key === 'brand' || key === 'condition' || key === 'filter' || key === 'page';
}

function extractUpstreamCatalogRevision(data) {
  const cand = data?.catalogRevision ?? data?.hostCatalogRevision ?? data?.snapshotRevision;
  return typeof cand === 'string' && cand.length > 0 ? cand : '';
}

async function loadDeclaredRouteCatalog(matchedRoute, searchParams) {
  let status = 200;
  let view = matchedRoute ? matchedRoute.view : 'not_found';
  let title = 'Storefront';
  let products = [];
  let facets = EMPTY_FACETS;
  let productDetail = null;
  let publicDataRevision = '0';
  let catalogRevision = '';
  const routeAssetRegistry = Object.create(null);

  if (!matchedRoute) {
    status = 404;
    view = 'not_found';
    title = 'Page Not Found';
  } else if (matchedRoute.view === 'home') {
    const upstream = await fetchCatalogJson('https://catalog.baci.internal/v1/search?limit=12', 'search');
    if (!upstream.ok) {
      status = 502;
      title = 'Catalog Temporarily Unavailable';
    } else {
      title = upstream.data.title || 'Featured Devices';
      products = (upstream.data.products || []).map((row) => normalizeSsrCatalogProduct(row, routeAssetRegistry));
      facets = normalizeSsrCatalogFacets(upstream.data.facets);
      publicDataRevision = formatUpstreamRevision(upstream.data);
      catalogRevision = extractUpstreamCatalogRevision(upstream.data);
    }
  } else if (matchedRoute.view === 'search') {
    const canonical = canonicalizeSearchParams(searchParams);
    const searchCat =
      matchedRoute.params.category ||
      matchedRoute.params.categorySlug ||
      matchedRoute.params.collection ||
      matchedRoute.params.collectionSlug ||
      matchedRoute.params.department ||
      '';
    const searchCatId =
      matchedRoute.params.categoryId || matchedRoute.params.collectionId || '';
    const searchTerm =
      matchedRoute.params.q ||
      matchedRoute.params.query ||
      matchedRoute.params.term ||
      matchedRoute.params.search ||
      matchedRoute.params.keyword ||
      matchedRoute.params.filter ||
      (Object.entries(matchedRoute.params).find(
        ([k]) =>
          !isFilterOnlyRouteParam(k) &&
          k !== 'category' &&
          k !== 'categoryId' &&
          k !== 'categorySlug' &&
          k !== 'collection' &&
          k !== 'collectionId' &&
          k !== 'collectionSlug' &&
          k !== 'department'
      )?.[1] ||
        '');
    if (searchCat) canonical.set('category', searchCat);
    if (searchCatId) canonical.set('categoryId', searchCatId);
    if (matchedRoute.params.brand) canonical.set('brand', matchedRoute.params.brand);
    if (matchedRoute.params.condition) canonical.set('condition', matchedRoute.params.condition);
    if (matchedRoute.params.page) canonical.set('page', matchedRoute.params.page);
    if (searchTerm) canonical.set('q', searchTerm);
    const qs = canonical.toString();
    const endpoint = qs
      ? \`https://catalog.baci.internal/v1/search?\${qs}\`
      : 'https://catalog.baci.internal/v1/search';
    const upstream = await fetchCatalogJson(endpoint, 'search');
    if (!upstream.ok) {
      status = 502;
      title = 'Search Temporarily Unavailable';
    } else {
      title = upstream.data.title || 'Search Catalog';
      products = (upstream.data.products || []).map((row) => normalizeSsrCatalogProduct(row, routeAssetRegistry));
      facets = normalizeSsrCatalogFacets(upstream.data.facets);
      publicDataRevision = formatUpstreamRevision(upstream.data);
      catalogRevision = extractUpstreamCatalogRevision(upstream.data);
    }
  } else if (matchedRoute.view === 'cart') {
    title = 'Your Cart';
  } else if (matchedRoute.view === 'editorial') {
    const paramValues = Object.values(matchedRoute.params);
    title = matchedRoute.params.pageSlug || matchedRoute.params.pageId || matchedRoute.params.page || paramValues[paramValues.length - 1] || 'Editorial';
  } else if (matchedRoute.view === 'collection') {
    const colEntries = Object.entries(matchedRoute.params);
    const nonFilterCol = [...colEntries].reverse().find(
      (e) => !isFilterOnlyRouteParam(e[0]) && e[0] !== 'categoryId' && e[0] !== 'collectionId'
    );
    const catIdParam =
      matchedRoute.params.categoryId || matchedRoute.params.collectionId || '';
    const categoryParam =
      matchedRoute.params.category ||
      matchedRoute.params.categorySlug ||
      matchedRoute.params.collection ||
      matchedRoute.params.collectionSlug ||
      matchedRoute.params.department ||
      matchedRoute.params.handle ||
      matchedRoute.params.slug ||
      (!catIdParam && nonFilterCol ? nonFilterCol[1] : '');
    const effectiveCategory = categoryParam === 'all' ? '' : categoryParam;
    const colQuery = canonicalizeSearchParams(searchParams);
    if (effectiveCategory) colQuery.set('category', effectiveCategory);
    else if (colQuery.get('category') === 'all') colQuery.delete('category');
    if (catIdParam) colQuery.set('categoryId', catIdParam);
    if (matchedRoute.params.brand) colQuery.set('brand', matchedRoute.params.brand);
    if (matchedRoute.params.condition) colQuery.set('condition', matchedRoute.params.condition);
    if (matchedRoute.params.page) colQuery.set('page', matchedRoute.params.page);
    if (matchedRoute.params.filter && !colQuery.get('q')) colQuery.set('q', matchedRoute.params.filter);
    const qs = colQuery.toString();
    const endpoint = qs
      ? \`https://catalog.baci.internal/v1/search?\${qs}\`
      : 'https://catalog.baci.internal/v1/search';
    const hasCatFilter = Boolean(colQuery.get('category') || catIdParam);
    const upstream = await fetchCatalogJson(endpoint, hasCatFilter ? 'collection' : 'search');
    if (!upstream.ok) {
      status = 502;
      title = 'Category Temporarily Unavailable';
    } else if (hasCatFilter && !upstream.data.categoryExists) {
      status = 404;
      view = 'not_found';
      title = 'Category Not Found';
    } else {
      title =
        upstream.data.title ||
        categoryParam ||
        catIdParam ||
        matchedRoute.params.brand ||
        matchedRoute.params.condition ||
        matchedRoute.params.filter ||
        'Collection';
      products = (upstream.data.products || []).map((row) => normalizeSsrCatalogProduct(row, routeAssetRegistry));
      facets = normalizeSsrCatalogFacets(upstream.data.facets);
      publicDataRevision = formatUpstreamRevision(upstream.data);
      catalogRevision = extractUpstreamCatalogRevision(upstream.data);
    }
  } else if (matchedRoute.view === 'product') {
    const paramEntries = Object.entries(matchedRoute.params);
    const isNonProductParam = (k) => NON_PRODUCT_PARAM_SET.has(k) || isFilterOnlyRouteParam(k);
    const explicitId = matchedRoute.params.productId || matchedRoute.params.id || '';
    const explicitSku = matchedRoute.params.sku || '';
    const fallbackProdEntry = [...paramEntries].reverse().find((e) => !isNonProductParam(e[0]) && e[0] !== 'productId' && e[0] !== 'id' && e[0] !== 'sku');
    const explicitSlug =
      matchedRoute.params.productSlug ||
      matchedRoute.params.product ||
      matchedRoute.params.itemSlug ||
      matchedRoute.params.slug ||
      matchedRoute.params.handle ||
      '';
    const productSlug = explicitSlug || (!explicitId && !explicitSku && fallbackProdEntry ? fallbackProdEntry[1] : '');
    if (!explicitSku && !productSlug && !explicitId) {
      status = 404;
      view = 'not_found';
      title = 'Product Not Found';
    } else {
      const categoryVal =
        matchedRoute.params.category || matchedRoute.params.categorySlug || matchedRoute.params.collection || matchedRoute.params.collectionSlug || '';
      const categoryIdVal =
        matchedRoute.params.categoryId || matchedRoute.params.collectionId || '';
      const reqVariant = matchedRoute.params.variantId || matchedRoute.params.variant || '';
      const qParts = [];
      if (categoryVal) qParts.push(\`category=\${encodeURIComponent(categoryVal)}\`);
      if (categoryIdVal) qParts.push(\`categoryId=\${encodeURIComponent(categoryIdVal)}\`);
      if (explicitSku) qParts.push(\`sku=\${encodeURIComponent(explicitSku)}\`);
      if (reqVariant && reqVariant.length <= 200) qParts.push(\`variantId=\${encodeURIComponent(reqVariant)}\`);
      if (productSlug) qParts.push(\`productSlug=\${encodeURIComponent(productSlug)}\`);
      if (explicitId) qParts.push(\`productId=\${encodeURIComponent(explicitId)}\`);
      const upstream = await fetchCatalogJson(\`https://catalog.baci.internal/v1/product?\${qParts.join('&')}\`, 'product');
      if (!upstream.ok) {
        status = 502;
        title = 'Product Temporarily Unavailable';
      } else if (!upstream.data.product) {
        status = 404;
        view = 'not_found';
        title = matchedRoute.isCategorizedAlias ? 'Page Not Found' : 'Product Not Found';
      } else {
        const rawUpstreamCanon = typeof upstream.data.product.canonicalPath === 'string' ? upstream.data.product.canonicalPath : '';
        const candidate = normalizeSsrCatalogProduct(upstream.data.product, routeAssetRegistry);
        const reqBrand = matchedRoute.params.brand || '';
        const reqCond = matchedRoute.params.condition || '';
        const idAliasKeys = ['productId', 'id'];
        const idMismatch =
          (Boolean(explicitId) && String(candidate.id) !== explicitId) ||
          idAliasKeys.some((k) => Boolean(matchedRoute.params[k]) && String(candidate.id) !== matchedRoute.params[k]);
        const skuMismatch =
          Boolean(explicitSku) &&
          candidate.sku !== explicitSku &&
          !(Array.isArray(candidate.variants) && candidate.variants.some((v) => v && v.sku === explicitSku));
        const slugAliasKeys = ['productSlug', 'product', 'itemSlug', 'slug', 'handle'];
        const slugMismatch =
          (Boolean(productSlug) && String(candidate.slug) !== productSlug) ||
          slugAliasKeys.some((k) => Boolean(matchedRoute.params[k]) && String(candidate.slug) !== matchedRoute.params[k]);
        const catAliasKeys = ['category', 'categorySlug', 'collection', 'collectionSlug'];
        const hasCatSlug = (want) => {
          const w = String(want).toLowerCase();
          return (
            (Boolean(candidate.categorySlug) && candidate.categorySlug.toLowerCase() === w) ||
            (Array.isArray(candidate.categorySlugs) &&
              candidate.categorySlugs.some((s) => typeof s === 'string' && s.toLowerCase() === w))
          );
        };
        const hasCatId = (want) => {
          const w = String(want).toLowerCase();
          return (
            (Boolean(candidate.categoryId) && candidate.categoryId.toLowerCase() === w) ||
            (Array.isArray(candidate.categoryIds) &&
              candidate.categoryIds.some((id) => typeof id === 'string' && id.toLowerCase() === w))
          );
        };
        // For matchedRoute.isCategorizedAlias (/sale/orbit-phone), qParts already passed
        // category=sale to get_edge_storefront_product, which validates both primary and
        // secondary product_categories memberships in SQL while projecting primary categorySlug.
        const aliasCategoryVerified = Boolean(matchedRoute.isCategorizedAlias && categoryVal);
        const aliasCanonOk =
          aliasCategoryVerified ||
          (Boolean(matchedRoute.isCategorizedAlias) &&
            !candidate.categorySlug &&
            Boolean(categoryVal && productSlug) &&
            rawUpstreamCanon === '/' + categoryVal + '/' + productSlug);
        const catMismatch =
          !aliasCanonOk &&
          ((Boolean(categoryVal) && !hasCatSlug(categoryVal)) ||
            catAliasKeys.some((k) => Boolean(matchedRoute.params[k]) && !hasCatSlug(matchedRoute.params[k])));
        const catIdAliasKeys = ['categoryId', 'collectionId'];
        const catIdMismatch =
          (Boolean(categoryIdVal) && !hasCatId(categoryIdVal)) ||
          catIdAliasKeys.some((k) => Boolean(matchedRoute.params[k]) && !hasCatId(matchedRoute.params[k]));
        const brandMismatch = Boolean(reqBrand) && (!candidate.brand || candidate.brand.toLowerCase() !== reqBrand.toLowerCase());
        const condMismatch = Boolean(reqCond) && (!candidate.condition || candidate.condition.toLowerCase() !== reqCond.toLowerCase());
        const varAliasKeys = ['variantId', 'variant'];
        const variantSkuMismatch =
          Boolean(explicitSku) &&
          Boolean(reqVariant) &&
          (!Array.isArray(candidate.variants) ||
            !candidate.variants.some(
              (v) =>
                v &&
                String(v.id) === reqVariant &&
                (v.sku === explicitSku || (!v.sku && candidate.sku === explicitSku))
            ));
        const variantMismatch =
          variantSkuMismatch ||
          (Boolean(reqVariant) && (!Array.isArray(candidate.variants) || !candidate.variants.some((v) => v && String(v.id) === reqVariant))) ||
          varAliasKeys.some((k) => Boolean(matchedRoute.params[k]) && (!Array.isArray(candidate.variants) || !candidate.variants.some((v) => v && String(v.id) === String(matchedRoute.params[k]))));
        if (idMismatch || skuMismatch || slugMismatch || catMismatch || catIdMismatch || brandMismatch || condMismatch || variantMismatch) {
          status = 404;
          view = 'not_found';
          title = 'Product Not Found';
        } else {
          productDetail = candidate;
          title = productDetail.name;
          publicDataRevision = formatUpstreamRevision(upstream.data);
          catalogRevision = extractUpstreamCatalogRevision(upstream.data);
        }
      }
    }
  }

  return { status, view, title, products, facets, productDetail, publicDataRevision, ...(catalogRevision ? { catalogRevision } : {}) };
}
`;
}
