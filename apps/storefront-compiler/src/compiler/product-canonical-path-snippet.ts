export function buildProductCanonicalPathSnippet(): string {
  return `
const SAFE_NAV_SEGMENT = /^[a-zA-Z0-9_-]+$/;

function isDynProductRouteSeg(seg) {
  return typeof seg === 'string' && (seg.startsWith(':') || (seg.startsWith('[') && seg.length >= 2 && seg.endsWith(']')));
}

function matchDeclaredRouteForProductCheck(pathname) {
  if (!Array.isArray(DECLARED_ROUTES)) {
    return typeof matchDeclaredRoute === 'function' ? matchDeclaredRoute(pathname) : null;
  }
  const reqSegs = pathname === '/' ? [] : pathname.slice(1).split('/');
  const entries = DECLARED_ROUTES
    .filter((r) => r && typeof r.path === 'string' && r.path.startsWith('/') && (r.path === '/' || !r.path.endsWith('/')) && !r.path.includes('//'))
    .map((route, idx) => {
      const segs = route.path === '/' ? [] : route.path.slice(1).split('/');
      const dynFlags = segs.map(isDynProductRouteSeg);
      const staticCount = dynFlags.filter((d) => !d).length;
      return { route, idx, segs, dynFlags, staticCount };
    })
    .sort((a, b) => {
      if (b.staticCount !== a.staticCount) return b.staticCount - a.staticCount;
      const minLen = Math.min(a.dynFlags.length, b.dynFlags.length);
      for (let i = 0; i < minLen; i++) {
        if (a.dynFlags[i] !== b.dynFlags[i]) return a.dynFlags[i] ? 1 : -1;
      }
      return a.idx - b.idx;
    });
  for (let e = 0; e < entries.length; e++) {
    const { route, segs, dynFlags } = entries[e];
    if (segs.length !== reqSegs.length) continue;
    const params = Object.create(null);
    let ok = true;
    for (let i = 0; i < segs.length; i++) {
      if (dynFlags[i]) {
        const nm = segs[i].startsWith(':') ? segs[i].slice(1) : segs[i].slice(1, -1);
        params[nm] = reqSegs[i];
      } else if (segs[i] !== reqSegs[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { view: route.view, path: route.path, params };
  }
  return null;
}

function isValidUpstreamProductCanonicalPath(p, candidate, expectedRoutePath) {
  if (
    typeof candidate !== 'string' ||
    candidate.length <= 1 ||
    !/^\\/[a-zA-Z0-9_/-]+$/.test(candidate) ||
    candidate.endsWith('/') ||
    candidate.includes('//') ||
    candidate === '/_baci' ||
    candidate.startsWith('/_baci/')
  ) {
    return false;
  }
  const rawSegs = candidate.slice(1).split('/');
  for (let sIdx = 0; sIdx < rawSegs.length; sIdx++) {
    if (!SAFE_NAV_SEGMENT.test(rawSegs[sIdx])) return false;
  }
  const matched = matchDeclaredRouteForProductCheck(candidate);
  if (
    !matched ||
    matched.view !== 'product' ||
    (expectedRoutePath && matched.path && matched.path !== expectedRoutePath) ||
    !matched.params ||
    typeof matched.params !== 'object'
  ) {
    return false;
  }
  const entries = Object.entries(matched.params);
  let matchedIdentity = false;
  let capturedSku = '';
  let capturedVar = '';
  for (let i = 0; i < entries.length; i++) {
    const k = entries[i][0];
    const val = entries[i][1];
    if (typeof val !== 'string' || !SAFE_NAV_SEGMENT.test(val)) return false;
    if (k === 'categoryId' || k === 'collectionId') {
      if (typeof p.categoryId !== 'string' || p.categoryId.length === 0 || val.toLowerCase() !== p.categoryId.toLowerCase()) return false;
    } else if (k === 'category' || k === 'categorySlug' || k === 'collection' || k === 'collectionSlug') {
      if (typeof p.categorySlug !== 'string' || p.categorySlug.length === 0 || p.categorySlug === 'catalog' || val.toLowerCase() !== p.categorySlug.toLowerCase()) return false;
    } else if (k === 'brand') {
      if (typeof p.brand !== 'string' || p.brand.length === 0 || val.toLowerCase() !== p.brand.toLowerCase()) return false;
    } else if (k === 'condition') {
      if (typeof p.condition !== 'string' || p.condition.length === 0 || val.toLowerCase() !== p.condition.toLowerCase()) return false;
    } else if (k === 'filter' || k === 'page') {
      return false;
    } else if (k === 'productId') {
      if (typeof p.id !== 'string' || p.id.length === 0 || val !== p.id) return false;
      matchedIdentity = true;
    } else if (k === 'sku') {
      const topMatch = typeof p.sku === 'string' && p.sku.length > 0 && p.sku === val;
      const varMatch = Array.isArray(p.variants) && p.variants.some((v) => v && typeof v.sku === 'string' && v.sku === val);
      if (!topMatch && !varMatch) return false;
      capturedSku = val;
      matchedIdentity = true;
    } else if (k === 'variant' || k === 'variantId') {
      if (!Array.isArray(p.variants) || !p.variants.some((v) => v && String(v.id || '') === val)) return false;
      capturedVar = val;
    } else {
      if (typeof p.slug !== 'string' || p.slug.length === 0 || val !== p.slug) return false;
      matchedIdentity = true;
    }
  }
  if (capturedSku && capturedVar) {
    const pairOk =
      Array.isArray(p.variants) &&
      p.variants.some(
        (v) =>
          v &&
          String(v.id || '') === capturedVar &&
          (v.sku === capturedSku || (!v.sku && p.sku === capturedSku))
      );
    if (!pairOk) return false;
  }
  return matchedIdentity;
}

function tryBuildSingleProductRoute(p, routePath, slug) {
  const segs = routePath.split('/').filter(Boolean);
  const dynIdx = [];
  for (let i = 0; i < segs.length; i++) {
    if (isDynProductRouteSeg(segs[i])) dynIdx.push(i);
    else if (!SAFE_NAV_SEGMENT.test(segs[i])) return undefined;
  }
  const NON_PROD_PARAMS = new Set(['variant', 'variantId', 'category', 'categoryId', 'categorySlug', 'collection', 'collectionId', 'collectionSlug', 'brand', 'condition', 'filter', 'page']);
  const EXPLICIT_PROD_PARAMS = new Set(['productSlug', 'product', 'itemSlug', 'productId', 'sku', 'slug', 'handle']);
  let explicitDyn;
  let hasSkuSeg = false;
  let hasVarSeg = false;
  for (let d = dynIdx.length - 1; d >= 0; d--) {
    const seg = segs[dynIdx[d]];
    const nm = seg.startsWith(':') ? seg.slice(1) : seg.slice(1, -1);
    if (nm === 'sku') hasSkuSeg = true;
    if (nm === 'variant' || nm === 'variantId') hasVarSeg = true;
    if (explicitDyn === undefined && EXPLICIT_PROD_PARAMS.has(nm)) {
      explicitDyn = dynIdx[d];
    }
  }
  let fallbackDyn;
  for (let d = dynIdx.length - 1; d >= 0; d--) {
    const seg = segs[dynIdx[d]];
    const nm = seg.startsWith(':') ? seg.slice(1) : seg.slice(1, -1);
    if (!NON_PROD_PARAMS.has(nm)) {
      fallbackDyn = dynIdx[d];
      break;
    }
  }
  const slugIdx = explicitDyn !== undefined ? explicitDyn : fallbackDyn;
  if (slugIdx === undefined) return undefined;
  const slugSeg = segs[slugIdx];
  const slugParam = slugSeg.startsWith(':') ? slugSeg.slice(1) : slugSeg.slice(1, -1);
  if (NON_PROD_PARAMS.has(slugParam)) return undefined;
  const safeTopSku = typeof p.sku === 'string' && SAFE_NAV_SEGMENT.test(p.sku) ? p.sku : '';
  let chosenVar = null;
  if (Array.isArray(p.variants)) {
    for (let vIdx = 0; vIdx < p.variants.length; vIdx++) {
      const v = p.variants[vIdx];
      if (!v || typeof v !== 'object') continue;
      const vId = v.id !== undefined && v.id !== null ? String(v.id) : '';
      const vSku = typeof v.sku === 'string' ? v.sku : '';
      const idOk = !hasVarSeg || SAFE_NAV_SEGMENT.test(vId);
      const skuOk = !hasSkuSeg || SAFE_NAV_SEGMENT.test(vSku) || (!vSku && Boolean(safeTopSku));
      if (idOk && skuOk && (hasVarSeg || SAFE_NAV_SEGMENT.test(vSku))) {
        chosenVar = { id: vId, sku: SAFE_NAV_SEGMENT.test(vSku) ? vSku : safeTopSku };
        break;
      }
    }
  }
  const out = [];
  const pushSafe = (val) => {
    if (typeof val !== 'string' || !SAFE_NAV_SEGMENT.test(val)) return false;
    out.push(val);
    return true;
  };
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (!isDynProductRouteSeg(s)) {
      out.push(s);
      continue;
    }
    const name = s.startsWith(':') ? s.slice(1) : s.slice(1, -1);
    if (name === 'categoryId' || name === 'collectionId') {
      if (!pushSafe(p.categoryId)) return undefined;
    } else if (name === 'category' || name === 'categorySlug' || name === 'collection' || name === 'collectionSlug') {
      if (!pushSafe(p.categorySlug)) return undefined;
    } else if (name === 'brand') {
      if (!pushSafe(p.brand)) return undefined;
    } else if (name === 'condition') {
      if (!pushSafe(p.condition)) return undefined;
    } else if (name === 'filter' || name === 'page') {
      return undefined;
    } else if (name === 'productId') {
      if (!pushSafe(p.id)) return undefined;
    } else if (name === 'sku') {
      const resolvedSku = hasVarSeg ? (chosenVar?.sku || '') : (safeTopSku || chosenVar?.sku || '');
      if (!pushSafe(resolvedSku)) return undefined;
    } else if (name === 'variant' || name === 'variantId') {
      if (!pushSafe(chosenVar?.id || '')) return undefined;
    } else if (name === 'productSlug' || name === 'product' || name === 'itemSlug' || name === 'slug' || name === 'handle' || i === slugIdx) {
      if (!pushSafe(slug)) return undefined;
    } else {
      return undefined;
    }
  }
  return '/' + out.join('/');
}

function resolveProductCanonicalPath(p) {
  if (!p || typeof p !== 'object') return undefined;
  if (isValidUpstreamProductCanonicalPath(p, p.canonicalPath)) {
    return p.canonicalPath;
  }
  if (!Array.isArray(DECLARED_ROUTES)) return undefined;
  const slug = typeof p.slug === 'string' && p.slug.length > 0 ? p.slug : '';
  for (let rIdx = 0; rIdx < DECLARED_ROUTES.length; rIdx++) {
    const r = DECLARED_ROUTES[rIdx];
    if (!r || r.view !== 'product' || typeof r.path !== 'string') continue;
    const built = tryBuildSingleProductRoute(p, r.path, slug);
    if (built !== undefined && isValidUpstreamProductCanonicalPath(p, built, r.path)) return built;
  }
  return undefined;
}
`;
}
