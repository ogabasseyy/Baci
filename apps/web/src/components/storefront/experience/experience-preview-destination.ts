import type { PublicProduct, RouteState } from '@baci/shared/experience';
import type {
  ExperienceFrameLaunch,
  ExperiencePreviewRouteView,
} from './experience-frame-types';

const SAFE_PREVIEW_SEG = /^[a-zA-Z0-9_-]+$/;
const NON_CATEGORY_PREFIXES = new Set(
  'products|product|items|item|p'.split('|')
);
const STRICT_CATALOG_QUALIFIERS = new Set(
  'categoryId|collectionId|productId|sku|brand|condition|variant|variantId'.split(
    '|'
  )
);
const CAT_SLUG_PARAMS = new Set(
  'category|categorySlug|collection|collectionSlug|department'.split('|')
);
const SEARCH_QUERY_PARAMS = new Set(
  'q|query|term|search|keyword|filter'.split('|')
);

function isDynSeg(seg: string): boolean {
  return (
    /^\[[a-zA-Z_][a-zA-Z0-9_]*\]$/.test(seg) ||
    /^:[a-zA-Z_][a-zA-Z0-9_]*$/.test(seg)
  );
}

function extractParamName(token: string): string {
  return token.startsWith(':') ? token.slice(1) : token.slice(1, -1);
}

function readRuntimeSafeSeg(obj: unknown, key: string): string | undefined {
  if (!obj || typeof obj !== 'object' || !(key in obj)) return undefined;
  const val = (obj as Record<string, unknown>)[key];
  return typeof val === 'string' && SAFE_PREVIEW_SEG.test(val)
    ? val
    : undefined;
}

export function matchPreviewRoute(
  routes: ExperienceFrameLaunch['routes'],
  pathname: string
) {
  if (!pathname.startsWith('/')) return null;
  const cleanPath = pathname.split(/[?#]/)[0] ?? pathname;
  const reqSegs = cleanPath === '/' ? [] : cleanPath.slice(1).split('/');
  if (reqSegs.some((s) => !SAFE_PREVIEW_SEG.test(s))) return null;
  const ranked = routes
    .map((route, idx) => {
      const segs = route.path === '/' ? [] : route.path.slice(1).split('/');
      const dynFlags = segs.map(isDynSeg);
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
  for (const { route, segs, dynFlags } of ranked) {
    if (segs.length !== reqSegs.length) continue;
    const params: Record<string, string> = {};
    const ok = segs.every((part, idx) => {
      const seg = reqSegs[idx] ?? '';
      if (dynFlags[idx]) {
        params[extractParamName(part)] = seg;
        return true;
      }
      return part === seg;
    });
    if (ok) return { path: route.path, view: route.view, params };
  }
  return null;
}

function extractRouteQualifiers(
  routes: ExperienceFrameLaunch['routes'],
  initialRoute?: RouteState
): Record<string, string> {
  const out: Record<string, string> = {};
  let matchedView: ExperiencePreviewRouteView | undefined;
  if (initialRoute?.canonicalPath) {
    const matched = matchPreviewRoute(routes, initialRoute.canonicalPath);
    if (matched) {
      matchedView = matched.view;
      Object.assign(out, matched.params);
    }
  }
  if (initialRoute?.params) {
    for (const [k, v] of Object.entries(initialRoute.params)) {
      if (SAFE_PREVIEW_SEG.test(v)) out[k] = v;
    }
  }
  const isCollectionLaunch =
    matchedView === 'collection' || initialRoute?.routeId === 'collection';
  if (isCollectionLaunch) {
    const colHandle = out.handle ?? out.slug;
    if (colHandle) out.collectionHandle = colHandle;
  }
  return out;
}

function extractProductQualifiers(
  routes: ExperienceFrameLaunch['routes'],
  product: PublicProduct
): Record<string, string> {
  const out: Record<string, string> = {};
  if (product.canonicalPath?.startsWith('/')) {
    const matched = matchPreviewRoute(routes, product.canonicalPath);
    if (matched?.view === 'product') Object.assign(out, matched.params);
    const segs = product.canonicalPath.split('/').filter(Boolean);
    const first = segs[0];
    if (
      segs.length === 2 &&
      segs[1] === product.slug &&
      first &&
      !NON_CATEGORY_PREFIXES.has(first) &&
      SAFE_PREVIEW_SEG.test(first) &&
      !out.category &&
      !out.categorySlug
    ) {
      out.category = first;
    }
  }
  return out;
}

function resolveCatalogParam(
  paramName: string,
  view: ExperiencePreviewRouteView,
  product: PublicProduct | undefined,
  prodQuals: Record<string, string>,
  routeQuals: Record<string, string>
): string | undefined {
  const pick = (...keys: string[]) => {
    for (const k of keys) if (prodQuals[k]) return prodQuals[k];
    for (const k of keys) if (routeQuals[k]) return routeQuals[k];
    return undefined;
  };
  if (paramName === 'categoryId' || paramName === 'collectionId') {
    return pick('categoryId', 'collectionId');
  }
  if (
    CAT_SLUG_PARAMS.has(paramName) ||
    (view === 'collection' && (paramName === 'slug' || paramName === 'handle'))
  ) {
    return pick(
      'category',
      'categorySlug',
      'collection',
      'collectionSlug',
      'department',
      'collectionHandle'
    );
  }
  if (paramName === 'variant' || paramName === 'variantId') {
    const fromProdCanon = prodQuals.variantId ?? prodQuals.variant;
    if (fromProdCanon) return fromProdCanon;
    if (product) {
      const launchVar = routeQuals.variantId ?? routeQuals.variant;
      if (launchVar && product.variants.some((v) => v.id === launchVar)) {
        return launchVar;
      }
      return product.variants.find((v) => SAFE_PREVIEW_SEG.test(v.id))?.id;
    }
    return routeQuals.variantId ?? routeQuals.variant;
  }
  if (paramName === 'productId') {
    return (
      (product && SAFE_PREVIEW_SEG.test(product.id) ? product.id : undefined) ??
      pick('productId')
    );
  }
  if (paramName === 'sku') {
    return (
      pick('sku') ??
      readRuntimeSafeSeg(product, 'sku') ??
      product?.variants
        .map((v) => readRuntimeSafeSeg(v, 'sku'))
        .find((s): s is string => Boolean(s))
    );
  }
  if (paramName === 'brand' || paramName === 'condition') {
    return pick(paramName) ?? readRuntimeSafeSeg(product, paramName);
  }
  if (paramName === 'page') return '1';
  if (SEARCH_QUERY_PARAMS.has(paramName)) {
    return (
      pick(paramName) ??
      (product && SAFE_PREVIEW_SEG.test(product.slug)
        ? product.slug
        : undefined) ??
      'phones'
    );
  }
  if (view === 'product') {
    return (
      prodQuals[paramName] ??
      (product && SAFE_PREVIEW_SEG.test(product.slug)
        ? product.slug
        : undefined) ??
      routeQuals[paramName]
    );
  }
  if (view === 'editorial') {
    return (
      routeQuals[paramName] ?? (paramName === 'section' ? 'section' : 'design')
    );
  }
  return pick(paramName);
}

function demoFallbackParam(
  paramName: string,
  view: ExperiencePreviewRouteView
): string {
  if (paramName === 'variant' || paramName === 'variantId') return 'variant-1';
  if (paramName === 'productId') return 'product-1';
  if (paramName === 'page') return '1';
  if (CAT_SLUG_PARAMS.has(paramName) || view === 'collection') return 'devices';
  if (view === 'product') return 'device';
  if (view === 'search') return 'phones';
  return paramName === 'section' ? 'section' : 'design';
}

export function buildPreviewDestination(
  routes: ExperienceFrameLaunch['routes'],
  route: ExperienceFrameLaunch['routes'][number],
  products?: PublicProduct[],
  initialRoute?: RouteState
): string | null {
  const tokenPattern = /\[[^\]]+\]|:[a-zA-Z_][a-zA-Z0-9_]*/g;
  const routeQuals = extractRouteQualifiers(routes, initialRoute);
  const catalogList = products ?? [];
  if (route.view === 'product') {
    for (const candidate of catalogList) {
      if (
        candidate.canonicalPath &&
        matchPreviewRoute(routes, candidate.canonicalPath)?.path === route.path
      ) {
        return candidate.canonicalPath;
      }
    }
  }
  for (const candidate of catalogList) {
    const prodQuals = extractProductQualifiers(routes, candidate);
    let ok = true;
    const built = route.path.replace(tokenPattern, (token) => {
      const val = resolveCatalogParam(
        extractParamName(token),
        route.view,
        candidate,
        prodQuals,
        routeQuals
      );
      if (!val) {
        ok = false;
        return '';
      }
      return val;
    });
    if (ok && matchPreviewRoute(routes, built)?.path === route.path)
      return built;
  }
  const hasCatalog = products !== undefined;
  const hasAnyCanonical = catalogList.some((p) => Boolean(p.canonicalPath));
  let valid = true;
  const fallbackBuilt = route.path.replace(tokenPattern, (token) => {
    const paramName = extractParamName(token);
    const fromRoute = resolveCatalogParam(
      paramName,
      route.view,
      catalogList[0],
      catalogList[0] ? extractProductQualifiers(routes, catalogList[0]) : {},
      routeQuals
    );
    if (fromRoute) return fromRoute;
    if (
      hasCatalog &&
      (route.view === 'product' ||
        STRICT_CATALOG_QUALIFIERS.has(paramName) ||
        hasAnyCanonical)
    ) {
      valid = false;
      return '';
    }
    return demoFallbackParam(paramName, route.view);
  });
  return valid && matchPreviewRoute(routes, fallbackBuilt)?.path === route.path
    ? fallbackBuilt
    : null;
}
