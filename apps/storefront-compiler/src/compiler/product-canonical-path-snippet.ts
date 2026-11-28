export function buildProductCanonicalPathSnippet(): string {
  return `
function isDynProductRouteSeg(seg) {
  return typeof seg === 'string' && (seg.startsWith(':') || (seg.startsWith('[') && seg.length >= 2 && seg.endsWith(']')));
}

function matchDeclaredRouteForProductCheck(pathname) {
  if (typeof matchDeclaredRoute === 'function') return matchDeclaredRoute(pathname);
  if (!Array.isArray(DECLARED_ROUTES)) return null;
  const dec = typeof decodeURIComponent === 'function' ? decodeURIComponent : (v) => v;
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
        try {
          const d = dec(reqSegs[i]);
          const nm = segs[i].startsWith(':') ? segs[i].slice(1) : segs[i].slice(1, -1);
          params[nm] = d;
        } catch {
          return null;
        }
      } else if (segs[i] !== reqSegs[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { view: route.view, params };
  }
  return null;
}

function isValidUpstreamProductCanonicalPath(p, candidate) {
  if (
    typeof candidate !== 'string' ||
    candidate.length <= 1 ||
    !candidate.startsWith('/') ||
    candidate.startsWith('//') ||
    candidate.endsWith('/') ||
    candidate.includes('//') ||
    /[?#\\\\]/.test(candidate) ||
    candidate === '/_baci' ||
    candidate.startsWith('/_baci/')
  ) {
    return false;
  }
  const matched = matchDeclaredRouteForProductCheck(candidate);
  if (!matched || matched.view !== 'product' || !matched.params || typeof matched.params !== 'object') {
    return false;
  }
  const entries = Object.entries(matched.params);
  let matchedIdentity = false;
  for (let i = 0; i < entries.length; i++) {
    const k = entries[i][0];
    const val = entries[i][1];
    if (typeof val !== 'string' || val.length === 0 || val === '.' || val === '..') return false;
    if (k === 'categoryId' || k === 'collectionId') {
      if (typeof p.categoryId === 'string' && p.categoryId.length > 0 && val !== p.categoryId) return false;
    } else if (k === 'category' || k === 'categorySlug' || k === 'collection' || k === 'collectionSlug') {
      if (typeof p.categorySlug === 'string' && p.categorySlug.length > 0 && p.categorySlug !== 'catalog' && val !== p.categorySlug) return false;
    } else if (k === 'brand') {
      if (typeof p.brand === 'string' && p.brand.length > 0 && val.toLowerCase() !== p.brand.toLowerCase()) return false;
    } else if (k === 'condition') {
      if (typeof p.condition === 'string' && p.condition.length > 0 && val.toLowerCase() !== p.condition.toLowerCase()) return false;
    } else if (k === 'filter' || k === 'page') {
      return false;
    } else if (k === 'productId') {
      if (typeof p.id !== 'string' || p.id.length === 0 || val !== p.id) return false;
      matchedIdentity = true;
    } else if (k === 'sku') {
      const topMatch = typeof p.sku === 'string' && p.sku.length > 0 && p.sku === val;
      const varMatch = Array.isArray(p.variants) && p.variants.some((v) => v && typeof v.sku === 'string' && v.sku === val);
      if (!topMatch && !varMatch) return false;
      matchedIdentity = true;
    } else if (k === 'variant' || k === 'variantId') {
      if (Array.isArray(p.variants) && p.variants.length > 0 && !p.variants.some((v) => v && String(v.id || '') === val)) return false;
    } else {
      if (typeof p.slug !== 'string' || p.slug.length === 0 || val !== p.slug) return false;
      matchedIdentity = true;
    }
  }
  return matchedIdentity;
}

function tryBuildSingleProductRoute(p, routePath, slug) {
  const segs = routePath.split('/').filter(Boolean);
  const dynIdx = [];
  for (let i = 0; i < segs.length; i++) {
    if (isDynProductRouteSeg(segs[i])) dynIdx.push(i);
  }
  const NON_PROD_PARAMS = new Set(['variant', 'variantId', 'category', 'categoryId', 'categorySlug', 'collection', 'collectionId', 'collectionSlug', 'brand', 'condition', 'filter', 'page']);
  const EXPLICIT_PROD_PARAMS = new Set(['productSlug', 'product', 'itemSlug', 'productId', 'sku', 'slug', 'handle']);
  let explicitDyn;
  for (let d = dynIdx.length - 1; d >= 0; d--) {
    const seg = segs[dynIdx[d]];
    const nm = seg.startsWith(':') ? seg.slice(1) : seg.slice(1, -1);
    if (EXPLICIT_PROD_PARAMS.has(nm)) {
      explicitDyn = dynIdx[d];
      break;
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
  const out = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (!isDynProductRouteSeg(s)) {
      out.push(s);
      continue;
    }
    const name = s.startsWith(':') ? s.slice(1) : s.slice(1, -1);
    if (name === 'categoryId' || name === 'collectionId') {
      if (typeof p.categoryId !== 'string' || p.categoryId.length === 0) return undefined;
      out.push(encodeURIComponent(p.categoryId));
    } else if (name === 'category' || name === 'categorySlug' || name === 'collection' || name === 'collectionSlug') {
      if (typeof p.categorySlug !== 'string' || p.categorySlug.length === 0) return undefined;
      out.push(encodeURIComponent(p.categorySlug));
    } else if (name === 'brand') {
      if (typeof p.brand !== 'string' || p.brand.length === 0) return undefined;
      out.push(encodeURIComponent(p.brand));
    } else if (name === 'condition') {
      if (typeof p.condition !== 'string' || p.condition.length === 0) return undefined;
      out.push(encodeURIComponent(p.condition));
    } else if (name === 'filter' || name === 'page') {
      return undefined;
    } else if (name === 'productId') {
      if (typeof p.id !== 'string' || p.id.length === 0) return undefined;
      out.push(encodeURIComponent(p.id));
    } else if (name === 'sku') {
      const topSku = typeof p.sku === 'string' && p.sku.length > 0 ? p.sku : '';
      const varSkus = Array.isArray(p.variants)
        ? Array.from(new Set(p.variants.map((v) => (v && typeof v.sku === 'string' && v.sku.length > 0 ? v.sku : '')).filter(Boolean)))
        : [];
      const resolvedSku = topSku || (varSkus.length === 1 ? varSkus[0] : '');
      if (!resolvedSku) return undefined;
      out.push(encodeURIComponent(resolvedSku));
    } else if (name === 'variant' || name === 'variantId') {
      const v0 = Array.isArray(p.variants) && p.variants[0] && p.variants[0].id ? String(p.variants[0].id) : '';
      if (!v0) return undefined;
      out.push(encodeURIComponent(v0));
    } else if (name === 'productSlug' || name === 'product' || name === 'itemSlug' || name === 'slug' || name === 'handle' || i === slugIdx) {
      out.push(encodeURIComponent(slug));
    } else {
      return undefined;
    }
  }
  return '/' + out.join('/');
}

function resolveProductCanonicalPath(p) {
  if (isValidUpstreamProductCanonicalPath(p, p?.canonicalPath)) {
    return p.canonicalPath;
  }
  const slug = typeof p?.slug === 'string' && p.slug.length > 0 ? p.slug : '';
  if (!slug || !Array.isArray(DECLARED_ROUTES)) return undefined;
  for (let rIdx = 0; rIdx < DECLARED_ROUTES.length; rIdx++) {
    const r = DECLARED_ROUTES[rIdx];
    if (!r || r.view !== 'product' || typeof r.path !== 'string') continue;
    const built = tryBuildSingleProductRoute(p, r.path, slug);
    if (built !== undefined) return built;
  }
  return undefined;
}
`;
}
