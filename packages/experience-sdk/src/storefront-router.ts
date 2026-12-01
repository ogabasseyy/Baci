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
  const actualSegments = trimmedPath.split('/').filter(Boolean);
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

  let bestMatch: {
    score: number;
    view: StorefrontDeclaredView;
    params: Record<string, string>;
  } | null = null;

  for (const route of routes) {
    const patternSegments = route.path.split('/').filter(Boolean);
    if (patternSegments.length !== decodedSegments.length) continue;
    const params = Object.create(null) as Record<string, string>;
    let score = 0;
    let matched = true;
    for (let i = 0; i < patternSegments.length; i += 1) {
      const pat = patternSegments[i] ?? '';
      const val = decodedSegments[i] ?? '';
      const paramName = parseDynamicParamName(pat);
      if (paramName) {
        Object.defineProperty(params, paramName, {
          value: val,
          enumerable: true,
          configurable: true,
          writable: true,
        });
        score += 1;
      } else if (pat === val) {
        score += 4;
      } else {
        matched = false;
        break;
      }
    }
    if (matched && (!bestMatch || score > bestMatch.score)) {
      bestMatch = { score, view: route.view, params };
    }
  }

  return bestMatch ? { view: bestMatch.view, params: bestMatch.params } : null;
}
