import { isValidStorefrontRoutePath } from '../schemas/worker-manifest';
import { StorefrontCompilerError } from './closed-graph-plugin';
import { remapReservedCatalogAssetId } from './remap-catalog-asset-id';

export { remapReservedCatalogAssetId };

export const BRIDGE_PREBUNDLE_VIRTUAL_ENTRY = '__baci_prebundled_app__.js';

const BRIDGE_OVERLAY_ROUTE_VIEWS = new Set([
  'home',
  'collection',
  'product',
  'search',
  'cart',
  'editorial',
]);

const BRIDGE_OVERLAY_HEADER_PREFIX = `import type { ReactElement } from 'react';\nimport { matchCategorizedStorefrontProductAlias, matchStorefrontRoute } from '@baci/experience-sdk';\nimport Entry from "./${BRIDGE_PREBUNDLE_VIRTUAL_ENTRY}";\nconst ORIGINAL_ROUTES = `;
const BRIDGE_OVERLAY_ROUTES_DELIMITER =
  ' as const;\nfunction BaciBridgeEntryAdapter(';

export function buildBridgeEntryAdapterSource(
  originalRoutes: ReadonlyArray<{ path: string; view: string }>
): string {
  const canonicalRoutes = originalRoutes.map((route) => ({
    path: route.path,
    view: route.view,
  }));
  return `${BRIDGE_OVERLAY_HEADER_PREFIX}${JSON.stringify(canonicalRoutes)} as const;
function BaciBridgeEntryAdapter(props: Record<string, unknown>) {
  const detailObj = props.productDetail && typeof props.productDetail === 'object' ? (props.productDetail as Record<string, unknown>) : null;
  const products =
    Array.isArray(props.products) && props.products.length > 0
      ? props.products
      : detailObj
        ? [detailObj]
        : [];
  const rev = typeof props.publicDataRevision === 'string' ? props.publicDataRevision : '0';
  const canonicalPath = typeof props.pathname === 'string' ? props.pathname : '/';
  const routePath = canonicalPath.split(/[?#]/)[0] || '/';
  const detailSlug = detailObj && typeof detailObj.slug === 'string' ? detailObj.slug : undefined;
  const matchedOriginal = matchStorefrontRoute(routePath, ORIGINAL_ROUTES);
  const matchedParams =
    matchedOriginal?.params ??
    (props.view === 'product'
      ? matchCategorizedStorefrontProductAlias(routePath, ORIGINAL_ROUTES, detailSlug)?.params
      : undefined) ??
    {};
  const resolvedView =
    props.view !== 'not_found' && matchedOriginal?.view
      ? matchedOriginal.view
      : typeof props.view === 'string'
        ? props.view
        : 'home';
  const route = props.route ?? {
    epoch: 1,
    routeId: resolvedView,
    canonicalPath,
    params: {
      ...matchedParams,
      ...(props.params && typeof props.params === 'object' ? (props.params as Record<string, string>) : {}),
    },
    publicDataRevision: rev,
  };
  const defaultCurrency = typeof props.currency === 'string' && props.currency ? props.currency : typeof detailObj?.currency === 'string' && detailObj.currency ? detailObj.currency : 'NGN';
  const catalog = props.catalog ?? {
    revision: rev,
    products: products.map((raw) => {
      const p = (raw ?? {}) as Record<string, unknown>;
      return {
        ...p,
        currency: typeof p.currency === 'string' && p.currency ? p.currency : defaultCurrency,
        image: typeof p.image === 'string' ? { assetId: p.image, alt: String(p.name ?? '') } : (p.image ?? null),
        variants: Array.isArray(p.variants) ? p.variants : [],
      };
    }),
  };
  const Comp = Entry as unknown as (p: Record<string, unknown>) => ReactElement | null;
  return <Comp {...props} route={route} catalog={catalog} />;
}
if (Entry && (typeof Entry === 'object' || typeof Entry === 'function') && 'storefrontManifest' in Entry) {
  (BaciBridgeEntryAdapter as unknown as Record<string, unknown>).storefrontManifest = (Entry as unknown as Record<string, unknown>).storefrontManifest;
}
export default BaciBridgeEntryAdapter;
`;
}

/**
 * Rewrites declared `catalog-product-*` manifest asset IDs to collision-free
 * `m-catprod-*` internal IDs so compiled `manifest.assets` never retains the
 * reserved `catalog-product-*` namespace; `assetIdAliases` maps the original
 * public `catalog-product-*` ID back to that remapped internal `mappedId`.
 */
export const MAX_BRIDGE_OVERLAY_BYTES = 64 * 1024;

export function buildDeclaredAssetsMap(
  declaredAssetIds: ReadonlySet<string>,
  assetIdAliases?: Readonly<Record<string, string>>,
  assetPathPrefix = '/assets'
): Record<string, string> {
  const base = assetPathPrefix.replace(/\/+$/, '');
  const map: Record<string, string> = {};
  for (const id of declaredAssetIds) {
    map[id] = `${base}/${id}`;
  }
  if (assetIdAliases) {
    for (const [origId, mappedId] of Object.entries(assetIdAliases)) {
      if (
        origId === mappedId ||
        declaredAssetIds.has(origId) ||
        !origId.startsWith('catalog-product-') ||
        !/^[a-z0-9-]{1,80}$/.test(origId) ||
        !/^m-catprod-[a-f0-9]{16}(?:-[1-9][0-9]*)?$/.test(mappedId) ||
        !declaredAssetIds.has(mappedId)
      ) {
        throw new StorefrontCompilerError(
          'GRAPH_ESCAPE_BLOCKED',
          `Invalid assetIdAliases entry "${origId}"`
        );
      }
      map[origId] = `${base}/${mappedId}`;
    }
  }
  return map;
}

/**
 * Enforces exact whole-body template equivalence for entryOverlaySource.
 * Never relax to prefix/header-only matching.
 */
export function assertTrustedBridgeOverlaySource(source: string): void {
  if (
    typeof source !== 'string' ||
    source.length === 0 ||
    Buffer.byteLength(source, 'utf8') > MAX_BRIDGE_OVERLAY_BYTES ||
    source.includes('\0')
  ) {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      'Invalid bridge overlay source budget'
    );
  }
  const delimiterIndex = source.startsWith(BRIDGE_OVERLAY_HEADER_PREFIX)
    ? source.indexOf(
        BRIDGE_OVERLAY_ROUTES_DELIMITER,
        BRIDGE_OVERLAY_HEADER_PREFIX.length
      )
    : -1;
  if (delimiterIndex === -1) {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      'Untrusted entryOverlaySource header rejected'
    );
  }
  const rawRoutesJson = source.slice(
    BRIDGE_OVERLAY_HEADER_PREFIX.length,
    delimiterIndex
  );
  let parsedRoutes: unknown;
  try {
    parsedRoutes = JSON.parse(rawRoutesJson);
  } catch {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      'Malformed entryOverlaySource route table'
    );
  }
  if (
    !Array.isArray(parsedRoutes) ||
    parsedRoutes.length === 0 ||
    parsedRoutes.length > 128
  ) {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      'Invalid entryOverlaySource route bounds'
    );
  }
  const validatedRoutes: { path: string; view: string }[] = [];
  for (const item of parsedRoutes) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new StorefrontCompilerError(
        'GRAPH_ESCAPE_BLOCKED',
        'Invalid entryOverlaySource route entry'
      );
    }
    const keys = Object.keys(item as Record<string, unknown>);
    const routePath = (item as { path?: unknown }).path;
    const view = (item as { view?: unknown }).view;
    if (
      keys.length !== 2 ||
      typeof routePath !== 'string' ||
      !isValidStorefrontRoutePath(routePath) ||
      typeof view !== 'string' ||
      !BRIDGE_OVERLAY_ROUTE_VIEWS.has(view)
    ) {
      throw new StorefrontCompilerError(
        'GRAPH_ESCAPE_BLOCKED',
        'Invalid entryOverlaySource route descriptor'
      );
    }
    validatedRoutes.push({ path: routePath, view });
  }
  if (buildBridgeEntryAdapterSource(validatedRoutes) !== source) {
    throw new StorefrontCompilerError(
      'GRAPH_ESCAPE_BLOCKED',
      'Untrusted entryOverlaySource body rejected'
    );
  }
}
