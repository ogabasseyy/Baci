import type { PublicBootstrap } from '@baci/shared/experience';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface PreviewCatalogCategory {
  id: string;
  slug: string;
  name?: string;
}

interface TableQueryBuilder {
  select: (cols: string) => TableQueryBuilder;
  eq: (col: string, val: unknown) => TableQueryBuilder;
  in: (col: string, vals: readonly string[]) => TableQueryBuilder;
  order?: (col: string, opts?: { ascending?: boolean }) => TableQueryBuilder;
  range?: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  limit: (n: number) => PromiseLike<{ data: unknown; error: unknown }>;
}

interface FromCapableClient {
  from?: (table: string) => TableQueryBuilder;
}

export function pickNonEmptyStrings(
  source: Record<string, unknown>,
  keys: readonly string[]
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of keys) {
    const val = source[key];
    if (typeof val === 'string' && val.length > 0) out[key] = val;
  }
  return out;
}

function addCleanToken(set: Set<string>, raw: unknown, excludeCatalog = false) {
  if (typeof raw !== 'string') return;
  const trimmed = raw.trim();
  if (!trimmed) return;
  if (excludeCatalog && trimmed.toLowerCase() === 'catalog') return;
  set.add(trimmed);
}

export async function enrichWorkerPreviewCategoryMemberships(options: {
  merchantId: string;
  bootstrap: PublicBootstrap;
  byId: Map<string, Record<string, unknown>>;
  anonClient?: SupabaseClient;
  supabase?: unknown;
  deadlineAt?: number;
}): Promise<PreviewCatalogCategory[]> {
  const {
    merchantId,
    bootstrap,
    byId,
    anonClient,
    supabase,
    deadlineAt = Number.POSITIVE_INFINITY,
  } = options;
  const categoriesById = new Map<string, PreviewCatalogCategory>();
  const categoriesBySlug = new Map<string, PreviewCatalogCategory>();
  const slugSets = new Map<string, Set<string>>();
  const idSets = new Map<string, Set<string>>();

  const ensureSets = (pid: string) => {
    let slugs = slugSets.get(pid);
    if (!slugs) {
      slugs = new Set<string>();
      slugSets.set(pid, slugs);
    }
    let ids = idSets.get(pid);
    if (!ids) {
      ids = new Set<string>();
      idSets.set(pid, ids);
    }
    return { slugs, ids };
  };

  const registerCategory = (
    idRaw: unknown,
    slugRaw: unknown,
    nameRaw?: unknown
  ) => {
    const id = typeof idRaw === 'string' ? idRaw.trim() : '';
    const slug = typeof slugRaw === 'string' ? slugRaw.trim() : '';
    const name = typeof nameRaw === 'string' ? nameRaw.trim() : '';
    if (!id && !slug) return;
    if (slug.toLowerCase() === 'all' || slug.toLowerCase() === 'catalog')
      return;
    const prev =
      (id ? categoriesById.get(id) : undefined) ??
      (slug ? categoriesBySlug.get(slug.toLowerCase()) : undefined);
    const entry: PreviewCatalogCategory = {
      id: id || prev?.id || '',
      slug: slug || prev?.slug || '',
      ...(name || prev?.name ? { name: name || prev?.name } : {}),
    };
    if (entry.id) categoriesById.set(entry.id, entry);
    if (entry.slug) categoriesBySlug.set(entry.slug.toLowerCase(), entry);
  };

  const rParams = bootstrap.route.params ?? {};
  const bootColSlug =
    bootstrap.route.routeId === 'collection'
      ? (rParams.category ??
        rParams.categorySlug ??
        rParams.collection ??
        rParams.collectionSlug ??
        rParams.department ??
        rParams.handle ??
        rParams.slug ??
        '')
      : '';
  const bootColId =
    bootstrap.route.routeId === 'collection'
      ? (rParams.categoryId ?? rParams.collectionId ?? '')
      : '';
  if (bootColSlug || bootColId) registerCategory(bootColId, bootColSlug);
  for (const item of bootstrap.catalog.products) {
    const sets = ensureSets(item.id);
    if (bootColSlug && bootColSlug.toLowerCase() !== 'all') {
      addCleanToken(sets.slugs, bootColSlug, true);
    }
    if (bootColId) addCleanToken(sets.ids, bootColId);
  }

  for (const [pid, prod] of byId) {
    const sets = ensureSets(pid);
    addCleanToken(sets.slugs, prod.categorySlug, true);
    addCleanToken(sets.ids, prod.categoryId);
    if (Array.isArray(prod.categorySlugs)) {
      for (const s of prod.categorySlugs) addCleanToken(sets.slugs, s, true);
    }
    if (Array.isArray(prod.categoryIds)) {
      for (const cid of prod.categoryIds) addCleanToken(sets.ids, cid);
    }
    registerCategory(prod.categoryId, prod.categorySlug);
  }

  const candidates = [anonClient, supabase].filter(
    (c): c is FromCapableClient =>
      Boolean(
        c &&
          typeof c === 'object' &&
          typeof (c as FromCapableClient).from === 'function'
      )
  );
  for (const db of candidates) {
    if (Date.now() >= deadlineAt) break;
    try {
      const catPageSize = 200;
      const activeCatIdSet = new Set<string>();
      let loadedAnyPage = false;
      for (
        let catPage = 0;
        catPage < 25 && Date.now() < deadlineAt;
        catPage++
      ) {
        const catBase = db
          .from?.('categories')
          .select('id, slug, name')
          .eq('merchant_id', merchantId)
          .eq('is_active', true);
        if (!catBase) break;
        const catOrdered =
          typeof catBase.order === 'function'
            ? catBase.order('id', { ascending: true })
            : catBase;
        const catStart = catPage * catPageSize;
        const catRes =
          typeof catOrdered.range === 'function'
            ? await catOrdered.range(catStart, catStart + catPageSize - 1)
            : await catOrdered.limit(catPageSize);
        if (!catRes || catRes.error || !Array.isArray(catRes.data)) break;
        loadedAnyPage = true;
        for (const raw of catRes.data) {
          if (!raw || typeof raw !== 'object') continue;
          const row = raw as Record<string, unknown>;
          registerCategory(row.id, row.slug, row.name);
          if (typeof row.id === 'string' && row.id) activeCatIdSet.add(row.id);
        }
        if (
          catRes.data.length < catPageSize ||
          typeof catOrdered.range !== 'function'
        ) {
          break;
        }
      }
      if (loadedAnyPage) {
        if (activeCatIdSet.size > 0 && byId.size > 0) {
          const allPids = [...byId.keys()];
          const pageSize = 500;
          let aborted = false;
          for (
            let offset = 0;
            offset < allPids.length && !aborted && Date.now() < deadlineAt;
            offset += 100
          ) {
            const pidBatch = allPids.slice(offset, offset + 100);
            for (
              let pageIdx = 0;
              pageIdx < 20 && Date.now() < deadlineAt;
              pageIdx++
            ) {
              // Query memberships by the 100-item product batch only; active merchant categories
              // are matched in memory via categoriesById to avoid oversized category_id URLs.
              const baseQuery = db
                .from?.('product_categories')
                .select('product_id, category_id')
                .in('product_id', pidBatch);
              if (!baseQuery) {
                aborted = true;
                break;
              }
              const ordered =
                typeof baseQuery.order === 'function'
                  ? (baseQuery
                      .order('product_id', { ascending: true })
                      .order?.('category_id', { ascending: true }) ?? baseQuery)
                  : baseQuery;
              const start = pageIdx * pageSize;
              const pcRes =
                typeof ordered.range === 'function'
                  ? await ordered.range(start, start + pageSize - 1)
                  : await ordered.limit(pageSize);
              if (!pcRes || pcRes.error || !Array.isArray(pcRes.data)) {
                aborted = true;
                break;
              }
              for (const rawLink of pcRes.data) {
                if (!rawLink || typeof rawLink !== 'object') continue;
                const link = rawLink as Record<string, unknown>;
                const pid =
                  typeof link.product_id === 'string' ? link.product_id : '';
                const cid =
                  typeof link.category_id === 'string' ? link.category_id : '';
                const cat =
                  cid && activeCatIdSet.has(cid)
                    ? categoriesById.get(cid)
                    : undefined;
                if (!pid || !cat || !byId.has(pid)) continue;
                const sets = ensureSets(pid);
                addCleanToken(sets.ids, cid);
                addCleanToken(sets.slugs, cat.slug, true);
              }
              if (
                pcRes.data.length < pageSize ||
                typeof ordered.range !== 'function'
              ) {
                break;
              }
            }
          }
        }
        break;
      }
    } catch {
      // Ignore partial mock clients without categories/product_categories tables.
    }
  }

  for (const [pid, prod] of byId) {
    const sets = ensureSets(pid);
    for (const cid of sets.ids) {
      const cat = categoriesById.get(cid);
      if (cat?.slug) addCleanToken(sets.slugs, cat.slug, true);
    }
    for (const cslug of sets.slugs) {
      const cat = categoriesBySlug.get(cslug.toLowerCase());
      if (cat?.id) addCleanToken(sets.ids, cat.id);
    }
    if (sets.slugs.size > 0) prod.categorySlugs = [...sets.slugs];
    if (sets.ids.size > 0) prod.categoryIds = [...sets.ids];
  }

  const out: PreviewCatalogCategory[] = [];
  const seenKeys = new Set<string>();
  for (const cat of [
    ...categoriesById.values(),
    ...categoriesBySlug.values(),
  ]) {
    const key = `${cat.id}:${cat.slug.toLowerCase()}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    out.push(cat);
  }
  return out;
}
