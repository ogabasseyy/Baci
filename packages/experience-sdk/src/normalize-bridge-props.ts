import type { PublicCatalog, RouteState } from '@baci/shared/experience';
import {
  matchStorefrontRoute,
  type StorefrontDeclaredView,
  type StorefrontProduct,
  type StorefrontRenderProps,
  type StorefrontRouteDeclaration,
  type StorefrontViewKind,
  VALID_STOREFRONT_VIEWS,
} from './storefront-router';

export interface StorefrontBridgeProps {
  route: RouteState;
  catalog: PublicCatalog;
  merchantSlug?: string;
}

export type StorefrontEntryProps =
  | StorefrontRenderProps
  | StorefrontBridgeProps;

const NON_PRODUCT_PARAM_RE =
  /^(?:locale|lang|country|category(?:Id|Slug)?|collection(?:Id|Slug)?|department|brand|condition|filter|page|variant(?:Id)?|sku|productId|id)$/;

function inferLocationMerchantSlug(): string {
  const loc = (
    globalThis as { location?: { pathname?: string; hostname?: string } }
  ).location;
  const pub = /^\/published\/([a-z0-9][a-z0-9-]{0,99})(?:\/|$)/.exec(
    loc?.pathname ?? ''
  );
  if (pub?.[1]) return pub[1];
  const hostParts = (loc?.hostname ?? '').split('.');
  const first = hostParts[0] ?? '';
  return hostParts.length >= 3 &&
    /^[a-z0-9][a-z0-9-]{0,99}$/.test(first) &&
    !['www', 'preview', 'builder', 'mcp', 'api'].includes(first)
    ? first
    : '';
}

export function normalizeEntryProps(
  input: StorefrontEntryProps,
  routes: readonly Readonly<StorefrontRouteDeclaration>[]
): StorefrontRenderProps {
  if ('pathname' in input && typeof input.pathname === 'string') return input;
  const bridge = input as StorefrontBridgeProps;
  const pathname = bridge.route?.canonicalPath || '/';
  const routePath = pathname.split(/[?#]/)[0] || '/';
  const matched = matchStorefrontRoute(routePath, routes);
  const rawView = bridge.route?.routeId ?? '';
  const view: StorefrontViewKind = VALID_STOREFRONT_VIEWS.has(rawView)
    ? (rawView as StorefrontDeclaredView)
    : (matched?.view ?? 'not_found');

  const products: StorefrontProduct[] = (bridge.catalog?.products ?? []).map(
    (p) => {
      const extra = p as unknown as Record<string, unknown>;
      return {
        id: p.id,
        slug: p.slug,
        ...(typeof extra.sku === 'string' && extra.sku
          ? { sku: extra.sku }
          : {}),
        name: p.name,
        ...(typeof extra.categorySlug === 'string'
          ? { categorySlug: extra.categorySlug }
          : {}),
        ...(typeof extra.categoryId === 'string'
          ? { categoryId: extra.categoryId }
          : {}),
        ...(typeof extra.brand === 'string' ? { brand: extra.brand } : {}),
        ...(typeof extra.condition === 'string'
          ? { condition: extra.condition }
          : {}),
        price: p.price,
        priceNgn: p.price,
        currency: p.currency,
        inStock: p.available ?? true,
        available: p.available ?? true,
        requiresVariant: p.requiresVariant,
        ...(typeof extra.imageUrl === 'string'
          ? { imageUrl: extra.imageUrl }
          : {}),
        ...(typeof extra.imageAlt === 'string'
          ? { imageAlt: extra.imageAlt }
          : {}),
        image: p.image,
        ...(typeof extra.shortSpecs === 'string'
          ? { shortSpecs: extra.shortSpecs }
          : {}),
        canonicalPath: p.canonicalPath,
        variants: (p.variants ?? []).map((v) => {
          const vExtra = v as unknown as Record<string, unknown>;
          return {
            id: v.id,
            ...(typeof vExtra.sku === 'string' && vExtra.sku
              ? { sku: vExtra.sku }
              : {}),
            label: v.label,
            ...(typeof vExtra.storage === 'string'
              ? { storage: vExtra.storage }
              : {}),
            ...(typeof vExtra.color === 'string'
              ? { color: vExtra.color }
              : {}),
            price: v.price ?? p.price,
            priceNgn: v.price ?? p.price,
            inStock: v.available,
            available: v.available,
          };
        }),
      };
    }
  );

  const params = {
    ...(matched?.params ?? {}),
    ...(bridge.route?.params ?? {}),
  };
  const explicitId = params.productId ?? params.id ?? '';
  const explicitSku = params.sku ?? '';
  const fallbackParam = [...Object.entries(params)]
    .reverse()
    .find(([k, v]) => v.length > 0 && !NON_PRODUCT_PARAM_RE.test(k))?.[1];
  const explicitSlug =
    params.productSlug ??
    params.product ??
    params.itemSlug ??
    params.slug ??
    params.handle ??
    '';
  const targetSlug =
    explicitSlug ||
    (!explicitId && !explicitSku && fallbackParam ? fallbackParam : '');
  const anySkuPresent = products.some(
    (p) => Boolean(p.sku) || p.variants.some((v) => Boolean(v.sku))
  );

  const productDetail =
    view !== 'product' || (!explicitId && !explicitSku && !targetSlug)
      ? null
      : (products.find((p) => {
          if (explicitId && p.id !== explicitId) return false;
          if (targetSlug && p.slug !== targetSlug && p.id !== targetSlug) {
            return false;
          }
          if (explicitSku) {
            if (anySkuPresent) {
              return (
                p.sku === explicitSku ||
                p.variants.some((v) => v.sku === explicitSku)
              );
            }
            return (
              p.canonicalPath === routePath ||
              (rawView === 'product' && products.length === 1)
            );
          }
          return true;
        }) ?? null);

  return {
    view,
    pathname,
    merchantSlug: bridge.merchantSlug || inferLocationMerchantSlug(),
    title: productDetail?.name ?? 'Storefront',
    products,
    facets: { brands: [], conditions: [], totalMatches: products.length },
    productDetail,
    publicDataRevision:
      bridge.route?.publicDataRevision ?? bridge.catalog?.revision ?? '0',
  };
}
