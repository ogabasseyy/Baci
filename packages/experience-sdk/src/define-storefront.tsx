import type { PublicCatalog, RouteState } from '@baci/shared/experience';
import { type ComponentType, Fragment, type ReactElement } from 'react';
import { matchCategorizedStorefrontProductAlias } from './categorized-product-alias';
import {
  defineCspAllowlist,
  type ExperienceCspAllowlistInput,
} from './csp-allowlist';
import type { AnyDefinedStorefrontSection } from './define-section';
import {
  matchStorefrontRoute,
  type StorefrontDeclaredView,
  type StorefrontFacetBucket,
  type StorefrontFacets,
  type StorefrontProduct,
  type StorefrontProductVariant,
  type StorefrontRenderProps,
  type StorefrontRouteDeclaration,
  type StorefrontViewKind,
  type StorefrontViewProps,
  VALID_STOREFRONT_VIEWS,
} from './storefront-router';

export {
  matchCategorizedStorefrontProductAlias,
  matchStorefrontRoute,
  type StorefrontDeclaredView,
  type StorefrontFacetBucket,
  type StorefrontFacets,
  type StorefrontProduct,
  type StorefrontProductVariant,
  type StorefrontRenderProps,
  type StorefrontRouteDeclaration,
  type StorefrontViewKind,
  type StorefrontViewProps,
};

export interface StorefrontSectionInstance {
  id: string;
  type: string;
  settings?: Record<string, unknown>;
}

export interface DefineStorefrontConfig {
  routes: readonly StorefrontRouteDeclaration[];
  views?: Partial<
    Record<
      StorefrontDeclaredView | 'notFound',
      ComponentType<StorefrontViewProps>
    >
  >;
  sections?: readonly AnyDefinedStorefrontSection[];
  defaultHomeLayout?: readonly StorefrontSectionInstance[];
  Shell?: ComponentType<{
    props: StorefrontViewProps;
    isNotFound: boolean;
    children: ReactElement;
  }>;
  cspAllowlist?: ExperienceCspAllowlistInput;
}

export interface ReadonlyExperienceCspAllowlist {
  readonly scriptOrigins: readonly string[];
  readonly connectOrigins: readonly string[];
  readonly imgOrigins: readonly string[];
}

export interface DefinedStorefrontMetadata {
  readonly routes: readonly Readonly<StorefrontRouteDeclaration>[];
  readonly cspAllowlist: ReadonlyExperienceCspAllowlist;
  readonly sectionTypes: readonly string[];
}

export interface StorefrontBridgeProps {
  route: RouteState;
  catalog: PublicCatalog;
  merchantSlug?: string;
}

export type StorefrontEntryProps =
  | StorefrontRenderProps
  | StorefrontBridgeProps;

export type DefinedStorefrontComponent = ComponentType<StorefrontEntryProps> & {
  readonly storefrontManifest: DefinedStorefrontMetadata;
};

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

function normalizeEntryProps(
  input: StorefrontEntryProps,
  routes: readonly Readonly<StorefrontRouteDeclaration>[]
): StorefrontRenderProps {
  if ('pathname' in input && typeof input.pathname === 'string') return input;
  const bridge = input as StorefrontBridgeProps;
  const pathname = bridge.route?.canonicalPath || '/';
  const matched = matchStorefrontRoute(
    pathname.split(/[?#]/)[0] || '/',
    routes
  );
  const rawView = bridge.route?.routeId ?? '';
  const view: StorefrontViewKind = VALID_STOREFRONT_VIEWS.has(rawView)
    ? (rawView as StorefrontDeclaredView)
    : (matched?.view ?? 'not_found');
  const products: StorefrontProduct[] = (bridge.catalog?.products ?? []).map(
    (p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      price: p.price,
      priceNgn: p.price,
      currency: p.currency,
      inStock: p.available ?? true,
      available: p.available ?? true,
      requiresVariant: p.requiresVariant,
      image: p.image,
      canonicalPath: p.canonicalPath,
      variants: (p.variants ?? []).map((v) => ({
        id: v.id,
        label: v.label,
        price: v.price ?? p.price,
        priceNgn: v.price ?? p.price,
        inStock: v.available,
        available: v.available,
      })),
    })
  );
  const params = {
    ...(matched?.params ?? {}),
    ...(bridge.route?.params ?? {}),
  };
  const NON_PRODUCT_PARAM_RE =
    /^(?:locale|lang|country|category(?:Id|Slug)?|collection(?:Id|Slug)?|department|brand|condition|filter|page)$/;
  const explicitId = params.productId ?? params.id;
  const fallbackParam = [...Object.entries(params)]
    .reverse()
    .find(([k, v]) => v.length > 0 && !NON_PRODUCT_PARAM_RE.test(k))?.[1];
  const target =
    params.productSlug ?? params.handle ?? params.slug ?? fallbackParam ?? '';
  const productDetail =
    view !== 'product'
      ? null
      : explicitId
        ? (products.find((p) => p.id === explicitId) ?? null)
        : target
          ? (products.find((p) => p.slug === target || p.id === target) ?? null)
          : null;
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

function DefaultNotFoundView({ pathname }: StorefrontViewProps): ReactElement {
  return (
    <main data-baci-status="404">
      <h1>Page Not Found</h1>
      <p>No storefront page exists at {pathname}.</p>
    </main>
  );
}

/** Enforces True-404 on unknown routes, upstream `not_found`, and missing PDPs. */
export function defineStorefront(
  config: DefineStorefrontConfig
): DefinedStorefrontComponent {
  if (!Array.isArray(config.routes) || config.routes.length === 0) {
    throw new Error('defineStorefront requires at least one route declaration');
  }
  for (const r of config.routes) {
    if (
      typeof r.path !== 'string' ||
      !r.path.startsWith('/') ||
      r.path.includes('//') ||
      (r.path !== '/' && r.path.endsWith('/')) ||
      r.path === '/_baci' ||
      r.path.startsWith('/_baci/') ||
      !VALID_STOREFRONT_VIEWS.has(r.view)
    ) {
      throw new Error(`Invalid storefront route declaration: "${r.path}"`);
    }
  }
  const cspAllowlist = defineCspAllowlist(config.cspAllowlist);
  const sectionMap = new Map<string, AnyDefinedStorefrontSection>();
  for (const sec of config.sections ?? []) {
    if (sectionMap.has(sec.type))
      throw new Error(`Duplicate storefront section type: "${sec.type}"`);
    sectionMap.set(sec.type, sec);
  }
  const frozenRoutes = Object.freeze(
    config.routes.map((r) => Object.freeze({ path: r.path, view: r.view }))
  );
  const NotFoundComponent = config.views?.notFound ?? DefaultNotFoundView;

  function StorefrontRoot(rawProps: StorefrontEntryProps): ReactElement {
    const renderProps = normalizeEntryProps(rawProps, frozenRoutes);
    const routePath = renderProps.pathname.split(/[?#]/)[0] || '/';
    const isUpstreamNotFound =
      renderProps.view === 'not_found' ||
      (renderProps.view === 'product' && renderProps.productDetail === null);
    const matched =
      matchStorefrontRoute(routePath, frozenRoutes) ??
      (!isUpstreamNotFound && renderProps.view === 'product'
        ? matchCategorizedStorefrontProductAlias(
            routePath,
            frozenRoutes,
            renderProps.productDetail?.slug
          )
        : null);
    const candidateView: StorefrontViewKind =
      isUpstreamNotFound || !matched ? 'not_found' : matched.view;
    const hasHomeSectionFallback =
      candidateView === 'home' &&
      Boolean(config.defaultHomeLayout && config.defaultHomeLayout.length > 0);
    const hasViewRenderer =
      candidateView !== 'not_found' &&
      (Boolean(config.views?.[candidateView]) || hasHomeSectionFallback);
    const effectiveView: StorefrontViewKind = hasViewRenderer
      ? candidateView
      : 'not_found';
    const viewProps: StorefrontViewProps = {
      ...renderProps,
      view: effectiveView,
      params: matched?.params ?? {},
    };

    let content: ReactElement;
    if (effectiveView === 'not_found') {
      content = <NotFoundComponent {...viewProps} />;
    } else {
      const ViewComponent = config.views?.[effectiveView];
      content = ViewComponent ? (
        <ViewComponent {...viewProps} />
      ) : (
        <main data-baci-view="home">
          {(config.defaultHomeLayout ?? []).map((instance) => {
            const sectionDef = sectionMap.get(instance.type);
            if (!sectionDef) return null;
            return (
              <Fragment key={instance.id}>
                {sectionDef.render(
                  instance.settings,
                  renderProps.merchantSlug,
                  renderProps.pathname
                )}
              </Fragment>
            );
          })}
        </main>
      );
    }
    if (config.Shell) {
      const ShellComponent = config.Shell;
      return (
        <ShellComponent
          isNotFound={effectiveView === 'not_found'}
          props={viewProps}
        >
          {content}
        </ShellComponent>
      );
    }
    return content;
  }
  return Object.assign(StorefrontRoot, {
    storefrontManifest: Object.freeze({
      routes: frozenRoutes,
      cspAllowlist: Object.freeze({
        scriptOrigins: Object.freeze([...cspAllowlist.scriptOrigins]),
        connectOrigins: Object.freeze([...cspAllowlist.connectOrigins]),
        imgOrigins: Object.freeze([...cspAllowlist.imgOrigins]),
      }),
      sectionTypes: Object.freeze(Array.from(sectionMap.keys())),
    }) satisfies DefinedStorefrontMetadata,
  });
}
