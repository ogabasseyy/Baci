export type StorefrontDeclaredView =
  | 'home'
  | 'collection'
  | 'product'
  | 'search'
  | 'cart'
  | 'editorial';

export type StorefrontViewKind = StorefrontDeclaredView | 'not_found';

export interface StorefrontRouteDeclaration {
  path: string;
  view: StorefrontDeclaredView;
}

export interface StorefrontFacetBucket {
  value: string;
  count: number;
}

export interface StorefrontFacets {
  brands: StorefrontFacetBucket[];
  conditions: StorefrontFacetBucket[];
  totalMatches: number;
}

export interface StorefrontProductVariant {
  id: string;
  sku?: string;
  label: string;
  storage?: string;
  color?: string;
  priceNgn?: number;
  price?: number;
  inStock: boolean;
  available?: boolean;
}

export interface StorefrontProduct {
  id: string;
  slug: string;
  sku?: string;
  name: string;
  categorySlug?: string;
  categoryId?: string;
  categoryName?: string;
  brand?: string;
  condition?: string;
  priceNgn?: number;
  price: number;
  currency?: string;
  inStock?: boolean;
  available?: boolean;
  requiresVariant?: boolean;
  imageUrl?: string;
  imageAlt?: string;
  image?: { assetId: string; alt: string } | null;
  shortSpecs?: string;
  canonicalPath?: string;
  variants: StorefrontProductVariant[];
}

export interface StorefrontRenderProps {
  view: StorefrontViewKind;
  pathname: string;
  workerOrigin?: string;
  merchantSlug: string;
  title: string;
  products: StorefrontProduct[];
  facets: StorefrontFacets;
  productDetail: StorefrontProduct | null;
  publicDataRevision: string;
  snapshotIncomplete?: boolean;
}

export interface StorefrontViewProps extends StorefrontRenderProps {
  params: Record<string, string>;
}

export const VALID_STOREFRONT_VIEWS: ReadonlySet<string> = new Set([
  'home',
  'collection',
  'product',
  'search',
  'cart',
  'editorial',
]);

function hasControlOrBackslash(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

function isCanonicalRoutePattern(path: string): boolean {
  if (
    typeof path !== 'string' ||
    !path.startsWith('/') ||
    path.includes('//')
  ) {
    return false;
  }
  return path === '/' || !path.endsWith('/');
}

function parseDynamicParamName(segment: string): string | null {
  if (segment.startsWith(':')) return segment.slice(1) || null;
  if (segment.startsWith('[') && segment.endsWith(']')) {
    return segment.slice(1, -1) || null;
  }
  return null;
}

export function matchStorefrontRoute(
  pathname: string,
  routes: readonly StorefrontRouteDeclaration[]
): { view: StorefrontDeclaredView; params: Record<string, string> } | null {
  if (
    typeof pathname !== 'string' ||
    !pathname.startsWith('/') ||
    pathname.startsWith('//') ||
    pathname.includes('//') ||
    hasControlOrBackslash(pathname)
  ) {
    return null;
  }
  const trimmedPath =
    pathname.length > 1 && pathname.endsWith('/')
      ? pathname.slice(0, -1)
      : pathname;
  const actualSegments =
    trimmedPath === '/' ? [] : trimmedPath.slice(1).split('/');
  const decodedSegments: string[] = [];
  for (const rawSeg of actualSegments) {
    try {
      const decoded = decodeURIComponent(rawSeg);
      if (!decoded || decoded.includes('/') || hasControlOrBackslash(decoded)) {
        return null;
      }
      decodedSegments.push(decoded);
    } catch {
      return null;
    }
  }
  if (decodedSegments[0]?.toLowerCase() === '_baci') {
    return null;
  }

  // Rank routes identically to @baci/storefront-compiler route-matcher-snippet:
  // 1. Higher static segment count wins
  // 2. Earlier static segment position wins
  // 3. Earlier declaration index wins
  const rankedRoutes = routes
    .filter(
      (route) =>
        isCanonicalRoutePattern(route.path) &&
        VALID_STOREFRONT_VIEWS.has(route.view)
    )
    .map((route, idx) => {
      const segs = route.path === '/' ? [] : route.path.slice(1).split('/');
      const dynParams = segs.map(parseDynamicParamName);
      const dynFlags = dynParams.map((p) => p !== null);
      const staticCount = dynFlags.filter((dyn) => !dyn).length;
      return { view: route.view, idx, segs, dynParams, dynFlags, staticCount };
    })
    .sort((a, b) => {
      if (b.staticCount !== a.staticCount) return b.staticCount - a.staticCount;
      const minLen = Math.min(a.dynFlags.length, b.dynFlags.length);
      for (let i = 0; i < minLen; i += 1) {
        if (a.dynFlags[i] !== b.dynFlags[i]) return a.dynFlags[i] ? 1 : -1;
      }
      return a.idx - b.idx;
    });

  for (const entry of rankedRoutes) {
    if (entry.segs.length !== decodedSegments.length) continue;
    const params = Object.create(null) as Record<string, string>;
    let matched = true;
    for (let i = 0; i < entry.segs.length; i += 1) {
      const pat = entry.segs[i] ?? '';
      const rawSeg = actualSegments[i] ?? '';
      const decoded = decodedSegments[i] ?? '';
      const paramName = entry.dynParams[i];
      if (paramName) {
        Object.defineProperty(params, paramName, {
          value: decoded,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      } else if (pat !== rawSeg) {
        matched = false;
        break;
      }
    }
    if (matched) return { view: entry.view, params };
  }

  return null;
}
