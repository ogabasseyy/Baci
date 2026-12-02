import type { SupabaseClient } from '@supabase/supabase-js';
import { mapPreviewAssetUrl } from './worker-preview-html';

export { mapPreviewAssetUrl };

const MAX_PREVIEW_DESCRIPTION_CHARS = 16384;
const MAX_TOTAL_DESCRIPTION_BYTES = 786432;
const MAX_PREVIEW_DOCUMENT_BYTES = 3932160;

function sliceCleanUtf16(value: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  if (value.length <= maxChars) return value;
  const code = value.charCodeAt(maxChars - 1);
  return value.slice(
    0,
    code >= 0xd800 && code <= 0xdbff ? maxChars - 1 : maxChars
  );
}

function clampAggregateDescriptions(
  byId: Map<string, Record<string, unknown>>
) {
  const entries = [...byId.values()].filter(
    (p) => typeof p.description === 'string' && p.description.length > 0
  );
  if (entries.length === 0) return;
  for (const p of entries)
    p.description = sliceCleanUtf16(
      p.description as string,
      MAX_PREVIEW_DESCRIPTION_CHARS
    );
  const measure = () =>
    entries.reduce(
      (s, p) => s + Buffer.byteLength(String(p.description ?? ''), 'utf8'),
      0
    );
  let cap = Math.max(
    64,
    Math.floor(MAX_TOTAL_DESCRIPTION_BYTES / entries.length)
  );
  while (measure() > MAX_TOTAL_DESCRIPTION_BYTES && cap >= 64) {
    for (const p of entries)
      p.description = sliceCleanUtf16(p.description as string, cap);
    if (measure() <= MAX_TOTAL_DESCRIPTION_BYTES) break;
    cap = Math.floor(cap / 2);
  }
  if (measure() > MAX_TOTAL_DESCRIPTION_BYTES)
    for (const p of entries) delete p.description;
}

export function serializeBoundedPreviewDocument(
  prefix: string,
  suffix: string,
  sanitizedState: Record<string, unknown>,
  escapeJson: (value: unknown) => string
): string {
  const build = (state: Record<string, unknown>) =>
    prefix + escapeJson(state) + suffix;
  const initial = build(sanitizedState);
  if (Buffer.byteLength(initial, 'utf8') <= MAX_PREVIEW_DOCUMENT_BYTES)
    return initial;
  const rawCat = sanitizedState.previewCatalog as
    | { products?: Record<string, unknown>[]; [k: string]: unknown }
    | undefined;
  const rawProducts = Array.isArray(rawCat?.products) ? rawCat.products : null;
  if (!rawCat || !rawProducts) return initial;

  const trimRow = (row: unknown, charCap: number) => {
    if (!row || typeof row !== 'object') return row;
    const rec = row as Record<string, unknown>;
    if (typeof rec.description !== 'string') return rec;
    if (charCap === 0) {
      const { description: _omitted, ...rest } = rec;
      return rest;
    }
    return { ...rec, description: sliceCleanUtf16(rec.description, charCap) };
  };

  for (const charCap of [2048, 512, 128, 0]) {
    const trimmed = rawProducts.map(
      (p) => trimRow(p, charCap) as Record<string, unknown>
    );
    const nextStateBase: Record<string, unknown> = {
      ...sanitizedState,
      ...(Array.isArray(sanitizedState.products)
        ? { products: sanitizedState.products.map((p) => trimRow(p, charCap)) }
        : {}),
      ...(sanitizedState.productDetail &&
      typeof sanitizedState.productDetail === 'object'
        ? { productDetail: trimRow(sanitizedState.productDetail, charCap) }
        : {}),
    };
    const candidate = build({
      ...nextStateBase,
      previewCatalog: { ...rawCat, products: trimmed },
    });
    if (Buffer.byteLength(candidate, 'utf8') <= MAX_PREVIEW_DOCUMENT_BYTES) {
      return candidate;
    }
    if (charCap === 0) {
      const priorityIds = new Set<string>();
      for (const r of Array.isArray(nextStateBase.products)
        ? nextStateBase.products
        : []) {
        if (
          r &&
          typeof r === 'object' &&
          typeof (r as { id?: unknown }).id === 'string'
        ) {
          priorityIds.add((r as { id: string }).id);
        }
      }
      const pd = nextStateBase.productDetail as
        | { id?: unknown }
        | null
        | undefined;
      if (pd && typeof pd === 'object' && typeof pd.id === 'string')
        priorityIds.add(pd.id);
      const prioritized = [
        ...trimmed.filter(
          (p) => typeof p?.id === 'string' && priorityIds.has(p.id)
        ),
        ...trimmed.filter(
          (p) => !(typeof p?.id === 'string' && priorityIds.has(p.id))
        ),
      ];
      let lo = 0;
      let hi = prioritized.length;
      const upstreamTotal =
        rawCat.facets &&
        typeof rawCat.facets === 'object' &&
        typeof (rawCat.facets as { totalMatches?: unknown }).totalMatches ===
          'number'
          ? (rawCat.facets as { totalMatches: number }).totalMatches
          : prioritized.length;
      const preservedFacets =
        rawCat.facets && typeof rawCat.facets === 'object'
          ? {
              ...(rawCat.facets as Record<string, unknown>),
              totalMatches: Math.max(upstreamTotal, prioritized.length),
            }
          : undefined;
      let best = build({
        ...nextStateBase,
        previewCatalog: {
          ...rawCat,
          products: [],
          incomplete: true,
          ...(preservedFacets ? { facets: preservedFacets } : {}),
        },
      });
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const sliced = prioritized.slice(0, mid);
        const attempt = build({
          ...nextStateBase,
          previewCatalog: {
            ...rawCat,
            products: sliced,
            ...(sliced.length < prioritized.length || rawCat.incomplete
              ? { incomplete: true }
              : {}),
            ...(preservedFacets ? { facets: preservedFacets } : {}),
          },
        });
        if (Buffer.byteLength(attempt, 'utf8') <= MAX_PREVIEW_DOCUMENT_BYTES) {
          best = attempt;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return best;
    }
  }
  return initial;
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
  deadlineAt?: number;
  onIncomplete?: () => void;
}): Promise<void> {
  const {
    merchantId,
    byId,
    anonClient,
    supabase,
    deadlineAt = Number.POSITIVE_INFINITY,
    onIncomplete,
  } = options;
  if (byId.size === 0) return;

  const missingIds = [...byId.entries()]
    .filter(([, p]) => typeof p.description !== 'string' || !p.description)
    .map(([id]) => id);
  if (missingIds.length === 0) {
    clampAggregateDescriptions(byId);
    return;
  }
  const candidates = [anonClient, supabase].filter((c): c is FromCapable =>
    Boolean(
      c &&
        typeof c === 'object' &&
        typeof (c as FromCapable).from === 'function'
    )
  );
  let descriptionsComplete = false;
  for (const db of candidates) {
    if (Date.now() >= deadlineAt) break;
    let aborted = false;
    try {
      const pageSize = 100;
      for (
        let offset = 0;
        offset < missingIds.length && !aborted;
        offset += 100
      ) {
        if (Date.now() >= deadlineAt) {
          aborted = true;
          break;
        }
        const batch = missingIds.slice(offset, offset + 100);
        let batchComplete = false;
        for (let pageIdx = 0; pageIdx < 10; pageIdx++) {
          if (Date.now() >= deadlineAt) {
            aborted = true;
            break;
          }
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
          for (const raw of res.data) {
            if (!raw || typeof raw !== 'object') continue;
            const row = raw as Record<string, unknown>;
            const id = typeof row.id === 'string' ? row.id : '';
            const desc =
              typeof row.description === 'string' ? row.description.trim() : '';
            const target = id ? byId.get(id) : undefined;
            if (target && desc)
              target.description = desc.slice(0, MAX_PREVIEW_DESCRIPTION_CHARS);
          }
          if (res.data.length < pageSize) {
            batchComplete =
              typeof ordered.range === 'function' || pageIdx === 0;
            break;
          }
          if (typeof ordered.range !== 'function') break;
        }
        if (!batchComplete) aborted = true;
      }
      if (!aborted) {
        descriptionsComplete = true;
        break;
      }
    } catch {
      // Try next candidate client or mark incomplete below.
    }
  }
  if (!descriptionsComplete) onIncomplete?.();
  clampAggregateDescriptions(byId);
}
