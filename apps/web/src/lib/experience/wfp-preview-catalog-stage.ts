import type { SupabaseClient } from '@supabase/supabase-js';
import { enrichUnpublishedOwnerDraftProducts } from './worker-preview-unpublished';

export interface StageWfpPreviewCatalogOptions {
  merchantId: string;
  buildDigest: string;
  supabase: SupabaseClient;
  putR2Object: (
    key: string,
    bytes: Uint8Array,
    contentType: string
  ) => Promise<void>;
}

/**
 * Snapshots a merchant's active products, variants, and categories under the
 * caller's RLS-scoped Supabase session (never service_role) into private R2 so
 * unpublished WfP preview Workers can serve `/v1/search` and `/v1/product`.
 */
interface PreviewCategoriesTableLike {
  select?: (cols: string) => {
    eq: (
      col: string,
      val: string
    ) => PromiseLike<{ data: unknown; error: unknown }>;
  };
}

interface PreviewSupabaseLike {
  from: (table: string) => PreviewCategoriesTableLike;
}

export async function stageWfpPreviewCatalogSnapshot(
  options: StageWfpPreviewCatalogOptions
): Promise<string> {
  const byId = new Map<string, Record<string, unknown>>();
  const deadlineAt = Date.now() + 8_000;
  const db = options.supabase as unknown as PreviewSupabaseLike;
  const hasProductsQuery = typeof db.from('products')?.select === 'function';

  const draftRes = await enrichUnpublishedOwnerDraftProducts({
    merchantId: options.merchantId,
    byId,
    supabase: options.supabase,
    deadlineAt,
  });
  if (hasProductsQuery && !draftRes.complete && byId.size < 512) {
    throw new Error('WFP_PREVIEW_CATALOG_STAGE_FAILED');
  }

  const categoriesById = new Map<string, { slug: string; name: string }>();
  const rawCategoriesTable = db.from('categories');
  if (typeof rawCategoriesTable?.select === 'function') {
    const catRes = await rawCategoriesTable
      .select('id, slug, name, is_active')
      .eq('merchant_id', options.merchantId);
    if (catRes.error) {
      throw new Error('WFP_PREVIEW_CATALOG_STAGE_FAILED');
    }
    if (Array.isArray(catRes.data)) {
      for (const raw of catRes.data) {
        if (!raw || typeof raw !== 'object') continue;
        const row = raw as Record<string, unknown>;
        if (row.is_active === false) continue;
        const id = typeof row.id === 'string' ? row.id.trim() : '';
        const slug =
          typeof row.slug === 'string' ? row.slug.trim().toLowerCase() : '';
        const name =
          typeof row.name === 'string' && row.name.trim()
            ? row.name.trim()
            : 'General';
        if (id) categoriesById.set(id, { slug, name });
      }
    }
  }

  const products: Record<string, unknown>[] = [];
  for (const prod of byId.values()) {
    const catId = typeof prod.categoryId === 'string' ? prod.categoryId : '';
    const cat = catId ? categoriesById.get(catId) : undefined;
    const slug = typeof prod.slug === 'string' ? prod.slug : String(prod.id);
    const catSlug =
      typeof prod.categorySlug === 'string' && prod.categorySlug
        ? prod.categorySlug
        : (cat?.slug ?? '');
    products.push({
      ...prod,
      categorySlug: catSlug,
      categoryName: cat?.name ?? 'General',
      canonicalPath: catSlug ? `/${catSlug}/${slug}` : `/products/${slug}`,
    });
  }

  const key = `releases/${options.merchantId.toLowerCase()}/previews/${options.buildDigest.toLowerCase()}/catalog.json`;
  const payload = {
    merchantId: options.merchantId.toLowerCase(),
    generation: 1,
    availabilityGeneration: 1,
    products,
  };
  await options.putR2Object(
    key,
    new TextEncoder().encode(JSON.stringify(payload)),
    'application/json; charset=utf-8'
  );
  return key;
}
