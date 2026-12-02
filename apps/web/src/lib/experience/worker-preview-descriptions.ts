import type { SupabaseClient } from '@supabase/supabase-js';

const MAX_PREVIEW_DESCRIPTION_CHARS = 16384;

export function mapPreviewAssetUrl(
  rawUrl: unknown,
  assetId: unknown,
  assetEntries: Readonly<Record<string, string>>
): string {
  if (typeof assetId === 'string' && assetEntries[assetId]) {
    return new URL(assetEntries[assetId]).href;
  }
  if (typeof rawUrl === 'string' && rawUrl.length > 0) {
    const match = rawUrl.match(/\/assets\/([a-z0-9-]{1,80})$/i);
    if (match?.[1] && assetEntries[match[1]]) {
      return new URL(assetEntries[match[1]]).href;
    }
    return rawUrl;
  }
  return '';
}

interface ProductTableBuilder {
  select: (cols: string) => ProductTableBuilder;
  eq: (col: string, val: unknown) => ProductTableBuilder;
  in: (col: string, vals: readonly string[]) => ProductTableBuilder;
  order?: (col: string, opts?: { ascending?: boolean }) => ProductTableBuilder;
  range?: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  limit: (n: number) => PromiseLike<{ data: unknown; error: unknown }>;
}

interface FromCapable {
  from?: (table: string) => ProductTableBuilder;
}

export async function enrichWorkerPreviewProductDescriptions(options: {
  merchantId: string;
  byId: Map<string, Record<string, unknown>>;
  anonClient?: SupabaseClient;
  supabase?: unknown;
}): Promise<void> {
  const { merchantId, byId, anonClient, supabase } = options;
  if (byId.size === 0) return;

  const missingIds = [...byId.entries()]
    .filter(
      ([, prod]) =>
        typeof prod.description !== 'string' || prod.description.length === 0
    )
    .map(([id]) => id);
  if (missingIds.length === 0) return;

  const candidates = [anonClient, supabase].filter((c): c is FromCapable =>
    Boolean(
      c &&
        typeof c === 'object' &&
        typeof (c as FromCapable).from === 'function'
    )
  );

  for (const db of candidates) {
    let loadedAny = false;
    let aborted = false;
    try {
      const pageSize = 100;
      for (
        let offset = 0;
        offset < missingIds.length && !aborted;
        offset += 100
      ) {
        const batch = missingIds.slice(offset, offset + 100);
        for (let pageIdx = 0; pageIdx < 10; pageIdx++) {
          const base = db
            .from?.('products')
            .select('id, description')
            .eq('merchant_id', merchantId)
            .in('id', batch);
          if (!base) {
            aborted = true;
            break;
          }
          const ordered =
            typeof base.order === 'function'
              ? base.order('id', { ascending: true })
              : base;
          const start = pageIdx * pageSize;
          const res =
            typeof ordered.range === 'function'
              ? await ordered.range(start, start + pageSize - 1)
              : await ordered.limit(pageSize);
          if (!res || res.error || !Array.isArray(res.data)) {
            aborted = true;
            break;
          }
          loadedAny = true;
          for (const raw of res.data) {
            if (!raw || typeof raw !== 'object') continue;
            const row = raw as Record<string, unknown>;
            const id = typeof row.id === 'string' ? row.id : '';
            const desc =
              typeof row.description === 'string' ? row.description.trim() : '';
            const target = id ? byId.get(id) : undefined;
            if (target && desc) {
              target.description = desc.slice(0, MAX_PREVIEW_DESCRIPTION_CHARS);
            }
          }
          if (
            res.data.length < pageSize ||
            typeof ordered.range !== 'function'
          ) {
            break;
          }
        }
      }
      if (loadedAny && !aborted) break;
    } catch {
      // Ignore partial mock clients without products table access.
    }
  }
}
