import type { PublicProduct } from '@baci/shared/experience';
import type {
  ExperienceFrameLaunch,
  ExperiencePreviewRouteView,
} from './experience-frame-types';

interface ExperiencePreviewNavigationProps {
  canonicalBase: string;
  routes: ExperienceFrameLaunch['routes'];
  products?: PublicProduct[];
  onNavigate: (href: string) => void;
}

const SAFE_PREVIEW_SEG = /^[a-zA-Z0-9_-]+$/;
const NON_CATEGORY_PREFIXES = new Set([
  'products',
  'product',
  'items',
  'item',
  'p',
]);

function readSafeField(obj: unknown, key: string): string | undefined {
  if (!obj || typeof obj !== 'object' || !(key in obj)) return undefined;
  const val = (obj as Record<string, unknown>)[key];
  return typeof val === 'string' && SAFE_PREVIEW_SEG.test(val)
    ? val
    : undefined;
}

function deriveProductCategory(product?: PublicProduct): string | undefined {
  if (!product) return undefined;
  const direct = readSafeField(product, 'categorySlug');
  if (direct) return direct;
  if (product.canonicalPath?.startsWith('/')) {
    const segs = product.canonicalPath.split('/').filter(Boolean);
    const first = segs[0];
    if (
      segs.length === 2 &&
      segs[1] === product.slug &&
      first &&
      !NON_CATEGORY_PREFIXES.has(first) &&
      SAFE_PREVIEW_SEG.test(first)
    ) {
      return first;
    }
  }
  return undefined;
}

function resolveParamFromProduct(
  paramName: string,
  view: ExperiencePreviewRouteView,
  product?: PublicProduct
): string | undefined {
  if (!product) return undefined;
  if (paramName === 'categoryId' || paramName === 'collectionId') {
    return readSafeField(product, 'categoryId');
  }
  if (
    paramName === 'category' ||
    paramName === 'categorySlug' ||
    paramName === 'collection' ||
    paramName === 'collectionSlug' ||
    paramName === 'department' ||
    (view === 'collection' && (paramName === 'slug' || paramName === 'handle'))
  ) {
    return deriveProductCategory(product);
  }
  if (paramName === 'variant' || paramName === 'variantId') {
    return product.variants.find((v) => SAFE_PREVIEW_SEG.test(v.id))?.id;
  }
  if (paramName === 'productId') {
    return SAFE_PREVIEW_SEG.test(product.id) ? product.id : undefined;
  }
  if (paramName === 'sku') {
    return (
      readSafeField(product, 'sku') ??
      product.variants
        .map((v) => readSafeField(v, 'sku'))
        .find((s): s is string => Boolean(s))
    );
  }
  if (paramName === 'brand') return readSafeField(product, 'brand');
  if (paramName === 'condition') return readSafeField(product, 'condition');
  if (view === 'product') {
    return SAFE_PREVIEW_SEG.test(product.slug) ? product.slug : undefined;
  }
  return undefined;
}

function fallbackPreviewParam(
  paramName: string,
  view: ExperiencePreviewRouteView
): string {
  if (paramName === 'categoryId' || paramName === 'collectionId')
    return 'cat-1';
  if (
    paramName === 'category' ||
    paramName === 'categorySlug' ||
    paramName === 'collection' ||
    paramName === 'collectionSlug' ||
    paramName === 'department'
  ) {
    return 'devices';
  }
  if (paramName === 'variant' || paramName === 'variantId') return 'variant-1';
  if (paramName === 'productId') return 'product-1';
  if (paramName === 'sku') return 'sku-1';
  if (paramName === 'brand') return 'baci';
  if (paramName === 'condition') return 'new';
  if (paramName === 'page') return '1';
  if (
    paramName === 'q' ||
    paramName === 'query' ||
    paramName === 'term' ||
    paramName === 'search' ||
    paramName === 'keyword' ||
    paramName === 'filter'
  ) {
    return 'phones';
  }
  if (view === 'collection') return 'devices';
  if (view === 'product') return 'device';
  if (view === 'search') return 'phones';
  return paramName === 'section' ? 'section' : 'design';
}

function buildPreviewDestination(
  route: ExperienceFrameLaunch['routes'][number],
  products: PublicProduct[] = []
): string {
  const tokenPattern = /\[[^\]]+\]|:[a-zA-Z_][a-zA-Z0-9_]*/g;
  const extractName = (token: string) =>
    token.startsWith(':') ? token.slice(1) : token.slice(1, -1);
  for (const candidate of products) {
    let allResolved = true;
    const built = route.path.replace(tokenPattern, (token) => {
      const val = resolveParamFromProduct(
        extractName(token),
        route.view,
        candidate
      );
      if (!val) {
        allResolved = false;
        return '';
      }
      return val;
    });
    if (allResolved) return built;
  }
  const primary = products[0];
  return route.path.replace(tokenPattern, (token) => {
    const paramName = extractName(token);
    return (
      resolveParamFromProduct(paramName, route.view, primary) ??
      fallbackPreviewParam(paramName, route.view)
    );
  });
}

export function ExperiencePreviewNavigation({
  canonicalBase,
  routes,
  products,
  onNavigate,
}: ExperiencePreviewNavigationProps) {
  return (
    <nav aria-label="Preview routes">
      {routes.map((route) => (
        <button
          type="button"
          key={route.path}
          onClick={() =>
            onNavigate(
              canonicalBase.replace(/\/$/, '') +
                buildPreviewDestination(route, products)
            )
          }
        >
          {route.view}
        </button>
      ))}
    </nav>
  );
}
