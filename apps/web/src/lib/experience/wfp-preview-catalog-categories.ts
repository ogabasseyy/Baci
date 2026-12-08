import type { SupabaseClient } from '@supabase/supabase-js';

export interface ActivePreviewCategory {
  id: string;
  slug: string;
  name: string;
}

interface FilterableRangeQuery {
  eq?: (col: string, val: string) => FilterableRangeQuery;
  in?: (col: string, vals: readonly string[]) => FilterableRangeQuery;
  order?: (col: string, opts?: { ascending?: boolean }) => FilterableRangeQuery;
  range?: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  then?: PromiseLike<{ data: unknown; error: unknown }>['then'];
}

interface CategoriesSupabaseLike {
  from: (table: string) => {
    select?: (cols: string) => FilterableRangeQuery;
  };
}

const CATEGORY_PAGE_SIZE = 500;
const MAX_CATEGORY_PAGES = 20;
const PRODUCT_CATEGORY_BATCH_SIZE = 100;

async function collectPagedRows(
  buildQuery: () => FilterableRangeQuery
): Promise<Record<string, unknown>[]> {
  const probe = buildQuery();
  if (typeof probe.range !== 'function') {
    const singleRes = await (probe as unknown as PromiseLike<{
      data: unknown;
      error: unknown;
    }>);
    if (singleRes?.error) {
      throw new Error('WFP_PREVIEW_CATALOG_STAGE_FAILED');
    }
    return Array.isArray(singleRes?.data)
      ? singleRes.data.filter(
          (r): r is Record<string, unknown> =>
            Boolean(r) && typeof r === 'object' && !Array.isArray(r)
        )
      : [];
  }

  const collected: Record<string, unknown>[] = [];
  for (let page = 0; page < MAX_CATEGORY_PAGES; page++) {
    const q = buildQuery();
    const from = page * CATEGORY_PAGE_SIZE;
    const to = from + CATEGORY_PAGE_SIZE - 1;
    const res = await q.range?.(from, to);
    if (!res || res.error || !Array.isArray(res.data)) {
      throw new Error('WFP_PREVIEW_CATALOG_STAGE_FAILED');
    }
    for (const raw of res.data) {
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        collected.push(raw as Record<string, unknown>);
      }
    }
    if (res.data.length < CATEGORY_PAGE_SIZE) {
      return collected;
    }
  }
  throw new Error('WFP_PREVIEW_CATALOG_CATEGORIES_TRUNCATED');
}

export async function loadPaginatedPreviewCategoriesAndLinks(options: {
  merchantId: string;
  productIds: readonly string[];
  supabase: SupabaseClient;
}): Promise<{
  categoriesById: Map<string, ActivePreviewCategory>;
  secondaryCategoryIdsByProduct: Map<string, string[]>;
}> {
  const db = options.supabase as unknown as CategoriesSupabaseLike;
  const categoriesById = new Map<string, ActivePreviewCategory>();
  const secondaryCategoryIdsByProduct = new Map<string, string[]>();

  const rawCategories = db.from('categories');
  if (typeof rawCategories?.select === 'function') {
    const selectFn = rawCategories.select.bind(rawCategories);
    const catRows = await collectPagedRows(() => {
      let q = selectFn('id, slug, name, is_active');
      if (typeof q.eq === 'function')
        q = q.eq('merchant_id', options.merchantId);
      if (typeof q.order === 'function') q = q.order('id', { ascending: true });
      return q;
    });
    for (const row of catRows) {
      if (row.is_active === false) continue;
      const id = typeof row.id === 'string' ? row.id.trim() : '';
      const slug =
        typeof row.slug === 'string' ? row.slug.trim().toLowerCase() : '';
      const name =
        typeof row.name === 'string' && row.name.trim()
          ? row.name.trim()
          : 'General';
      if (id) categoriesById.set(id, { id, slug, name });
    }
  }

  const rawLinks = db.from('product_categories');
  if (
    options.productIds.length > 0 &&
    typeof rawLinks?.select === 'function' &&
    typeof rawLinks.select('product_id, category_id')?.in === 'function'
  ) {
    const selectLinks = rawLinks.select.bind(rawLinks);
    for (
      let offset = 0;
      offset < options.productIds.length;
      offset += PRODUCT_CATEGORY_BATCH_SIZE
    ) {
      const batch = options.productIds.slice(
        offset,
        offset + PRODUCT_CATEGORY_BATCH_SIZE
      );
      const linkRows = await collectPagedRows(() => {
        let q = selectLinks('product_id, category_id');
        if (typeof q.in === 'function') q = q.in('product_id', batch);
        if (typeof q.order === 'function') {
          q =
            q
              .order('product_id', { ascending: true })
              .order?.('category_id', { ascending: true }) ?? q;
        }
        return q;
      });
      for (const row of linkRows) {
        const pid =
          typeof row.product_id === 'string' ? row.product_id.trim() : '';
        const cid =
          typeof row.category_id === 'string' ? row.category_id.trim() : '';
        if (!pid || !cid || !categoriesById.has(cid)) continue;
        const list = secondaryCategoryIdsByProduct.get(pid) ?? [];
        if (!list.includes(cid)) list.push(cid);
        secondaryCategoryIdsByProduct.set(pid, list);
      }
    }
  }

  return { categoriesById, secondaryCategoryIdsByProduct };
}
