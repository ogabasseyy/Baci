import {
  isPreviewDeadlineReached,
  withQueryAbortSignal,
} from './worker-preview-query-abort';

interface DraftVariantRpcClient {
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

const VARIANT_RPC_ROW_LIMIT = 1000;

export async function loadDraftVariantRows(
  db: DraftVariantRpcClient,
  productIds: readonly string[],
  deadlineAt: number,
  signal?: AbortSignal
): Promise<{ rows: unknown[]; cappedIds: Set<string> } | null> {
  const result = { rows: [] as unknown[], cappedIds: new Set<string>() };
  const pending = [productIds];
  while (pending.length > 0) {
    const ids = pending.pop();
    if (!ids?.length || isPreviewDeadlineReached(deadlineAt, signal))
      return null;
    const response = await withQueryAbortSignal(
      db.rpc('get_storefront_product_variants', { p_product_ids: ids }),
      signal
    );
    if (!response || response.error || !Array.isArray(response.data)) {
      return null;
    }
    if (response.data.length < VARIANT_RPC_ROW_LIMIT) {
      result.rows.push(...response.data);
    } else if (ids.length === 1) {
      for (const id of ids) result.cappedIds.add(id);
    } else {
      // A response at the PostgREST limit may be truncated. Split whole
      // product groups so any accepted product has its full variant set.
      const midpoint = Math.floor(ids.length / 2);
      pending.push(ids.slice(midpoint), ids.slice(0, midpoint));
    }
  }
  return result;
}
