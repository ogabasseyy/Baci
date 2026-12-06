import type { PublicBootstrap } from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isCategorizedExperienceProductPath } from './route-ownership';
import { withQueryAbortSignal } from './worker-preview-query-abort';

type BootstrapProduct = PublicBootstrap['catalog']['products'][number] & {
  available?: boolean;
  inStock?: boolean;
  sku?: string;
  brand?: string;
  condition?: string;
  categorySlug?: string;
  categoryId?: string;
  description?: string;
  shortSpecs?: string;
};

type BootstrapVariant = BootstrapProduct['variants'][number] & {
  sku?: string;
};

function inferCategorySlugFromPath(canonicalPath?: string): string | undefined {
  if (!canonicalPath || !isCategorizedExperienceProductPath(canonicalPath)) {
    return undefined;
  }
  return canonicalPath.split('/')[1] || undefined;
}

export function createBootstrapEdgeCatalogClient(
  merchantId: string,
  bootstrap: PublicBootstrap,
  fallbackRpcClient?: {
    rpc?: (
      fn: string,
      params: Record<string, unknown>
    ) => PromiseLike<{ data: unknown; error: unknown }>;
  }
): SupabaseClient {
  const routeParams = bootstrap.route.params ?? {};
  const fallbackCategorySlug =
    routeParams.category ??
    routeParams.categorySlug ??
    routeParams.collection ??
    routeParams.collectionSlug;
  const fallbackCategoryId = routeParams.categoryId ?? routeParams.collectionId;

  const mapProduct = (raw: PublicBootstrap['catalog']['products'][number]) => {
    const p = raw as BootstrapProduct;
    const avail =
      typeof p.available === 'boolean'
        ? p.available
        : typeof p.inStock === 'boolean'
          ? p.inStock
          : p.variants.length === 0 || p.variants.some((v) => v.available);
    const categorySlug =
      p.categorySlug ??
      inferCategorySlugFromPath(p.canonicalPath) ??
      fallbackCategorySlug;
    const categoryId = p.categoryId ?? fallbackCategoryId;
    const requiresVariant =
      typeof p.requiresVariant === 'boolean'
        ? p.requiresVariant
        : p.variants.length > 0;
    return {
      id: p.id,
      slug: p.slug,
      name: p.name,
      price: p.price,
      priceNgn: p.price,
      currency: p.currency ?? bootstrap.currency ?? 'NGN',
      image:
        typeof p.image === 'object' && p.image
          ? {
              assetId: p.image.assetId,
              alt: p.image.alt || p.name,
            }
          : null,
      inStock: avail,
      available: avail,
      requiresVariant,
      has_variants: requiresVariant,
      ...(p.sku ? { sku: p.sku } : {}),
      ...(p.brand ? { brand: p.brand } : {}),
      ...(p.condition ? { condition: p.condition } : {}),
      ...(categorySlug ? { categorySlug } : {}),
      ...(categoryId ? { categoryId } : {}),
      ...(p.description ? { description: p.description } : {}),
      ...(p.shortSpecs ? { shortSpecs: p.shortSpecs } : {}),
      ...(p.canonicalPath ? { canonicalPath: p.canonicalPath } : {}),
      variants: p.variants.map((rawVar) => {
        const v = rawVar as BootstrapVariant;
        return {
          id: v.id,
          label: v.label,
          price: v.price ?? p.price,
          priceNgn: v.price ?? p.price,
          available: v.available,
          inStock: v.available,
          ...(v.sku ? { sku: v.sku } : {}),
        };
      }),
    };
  };

  const strParam = (params: Record<string, unknown>, key: string) =>
    typeof params[key] === 'string' && params[key].trim().length > 0
      ? params[key].trim()
      : null;

  const matchesQualifiers = (
    item: ReturnType<typeof mapProduct>,
    catSlug: string | null,
    catId: string | null,
    brand: string | null,
    condition: string | null
  ) => {
    if (
      catSlug &&
      (!item.categorySlug ||
        item.categorySlug.toLowerCase() !== catSlug.toLowerCase())
    ) {
      return false;
    }
    if (
      catId &&
      (!item.categoryId ||
        item.categoryId.toLowerCase() !== catId.toLowerCase())
    ) {
      return false;
    }
    if (
      brand &&
      (!item.brand || item.brand.toLowerCase() !== brand.toLowerCase())
    ) {
      return false;
    }
    if (
      condition &&
      (!item.condition ||
        item.condition.toLowerCase() !== condition.toLowerCase())
    ) {
      return false;
    }
    return true;
  };

  const evaluate = (fn: string, params: Record<string, unknown>) => {
    if (params.p_merchant_id !== merchantId) {
      return { data: null, error: { message: 'TENANT_MISMATCH' } };
    }
    const items = bootstrap.catalog.products.map(mapProduct);
    const catSlug = strParam(params, 'p_category_slug');
    const catId = strParam(params, 'p_category_id');
    const brand = strParam(params, 'p_brand');
    const condition = strParam(params, 'p_condition');

    if (fn === 'search_edge_storefront_catalog') {
      const q = (strParam(params, 'p_query') ?? '').toLowerCase();
      const matched = items.filter(
        (i) =>
          matchesQualifiers(i, catSlug, catId, brand, condition) &&
          (!q ||
            i.name.toLowerCase().includes(q) ||
            i.slug.toLowerCase().includes(q) ||
            (i.brand ? i.brand.toLowerCase().includes(q) : false) ||
            (i.sku ? i.sku.toLowerCase().includes(q) : false) ||
            (i.description ? i.description.toLowerCase().includes(q) : false))
      );
      const rawLimit = Number(params.p_limit);
      const limit =
        Number.isInteger(rawLimit) && rawLimit >= 1
          ? Math.min(rawLimit, 48)
          : 12;
      const rawPage = Number(params.p_page);
      const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
      const start = (page - 1) * limit;
      const products = matched.slice(start, start + limit);
      const categoryExists =
        (!catSlug && !catId) ||
        items.some((i) => matchesQualifiers(i, catSlug, catId, null, null));
      return {
        data: {
          merchantId,
          generation: 1,
          availabilityGeneration: 1,
          ...(bootstrap.catalog.revision
            ? { catalogRevision: bootstrap.catalog.revision }
            : {}),
          categoryExists,
          products,
          facets: { brands: [], conditions: [], totalMatches: matched.length },
        },
        error: null,
      };
    }
    if (fn === 'get_edge_storefront_product') {
      const slug = strParam(params, 'p_product_slug');
      const id = strParam(params, 'p_product_id');
      const sku = strParam(params, 'p_sku');
      const product =
        items.find(
          (i) =>
            matchesQualifiers(i, catSlug, catId, null, null) &&
            (!slug || i.slug === slug) &&
            (!id || i.id === id) &&
            (!sku ||
              i.sku === sku ||
              i.variants.some((v) => 'sku' in v && v.sku === sku))
        ) ?? null;
      return {
        data: {
          merchantId,
          generation: 1,
          availabilityGeneration: 1,
          ...(bootstrap.catalog.revision
            ? { catalogRevision: bootstrap.catalog.revision }
            : {}),
          product,
        },
        error: null,
      };
    }
    return { data: null, error: { message: `Unsupported RPC: ${fn}` } };
  };

  return {
    rpc: (fn: string, params: Record<string, unknown>) => {
      let boundSignal: AbortSignal | undefined;
      let started: Promise<{ data: unknown; error: unknown }> | undefined;
      const run = async (): Promise<{ data: unknown; error: unknown }> => {
        const local = evaluate(fn, params);
        if (local.error || !fallbackRpcClient?.rpc) return local;
        const needsUpstream =
          fn === 'search_edge_storefront_catalog' ||
          (fn === 'get_edge_storefront_product' &&
            (local.data as { product?: unknown } | null)?.product === null);
        if (!needsUpstream) return local;
        try {
          if (boundSignal?.aborted) {
            throw boundSignal.reason ?? new Error('Aborted');
          }
          const dbRes = await withQueryAbortSignal(
            fallbackRpcClient.rpc(fn, params),
            boundSignal
          );
          const d =
            !dbRes.error && dbRes.data && typeof dbRes.data === 'object'
              ? (dbRes.data as Record<string, unknown>)
              : null;
          if (d && d.merchantId === merchantId && Number(d.generation) <= 0) {
            return {
              data: {
                ...(local.data as Record<string, unknown>),
                unpublishedFallback: true,
              },
              error: null,
            };
          }
          if (
            d &&
            d.merchantId === merchantId &&
            ((fn === 'search_edge_storefront_catalog' &&
              Array.isArray(d.products)) ||
              (fn === 'get_edge_storefront_product' && 'product' in d))
          ) {
            return { data: d, error: null };
          }
        } catch {
          // Upstream RPC threw or aborted; mark route-scoped bootstrap fallback as incomplete.
        }
        return {
          data: {
            ...(local.data as Record<string, unknown>),
            bootstrapFallback: true,
          },
          error: null,
        };
      };
      const query: PromiseLike<{ data: unknown; error: unknown }> & {
        abortSignal: (s: AbortSignal) => typeof query;
      } = {
        abortSignal(s: AbortSignal) {
          boundSignal = s;
          return query;
        },
        // biome-ignore lint/suspicious/noThenProperty: PostgrestBuilder-compatible lazy query handle so .abortSignal() binds before execution
        then(onfulfilled, onrejected) {
          started ??= run();
          return started.then(onfulfilled, onrejected);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
}
