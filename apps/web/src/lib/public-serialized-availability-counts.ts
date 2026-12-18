import type { SupabaseClient } from '@supabase/supabase-js';

export const PUBLIC_SERIALIZED_COUNTS_BATCH_SIZE = 200;
export const PUBLIC_SERIALIZED_COUNTS_PAGE_SIZE = 1000;

interface PublicSerializedAvailabilityCountRow {
  product_id: string;
  variant_id?: string | null;
  public_available_units: number;
}

function isPublicSerializedAvailabilityCountRow(
  value: unknown
): value is PublicSerializedAvailabilityCountRow {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const row = value as Record<string, unknown>;
  return (
    typeof row.product_id === 'string' &&
    (typeof row.variant_id === 'string' ||
      row.variant_id === null ||
      typeof row.variant_id === 'undefined') &&
    typeof row.public_available_units === 'number'
  );
}

export function indexPublicSerializedAvailabilityCounts(data: unknown) {
  const counts = Array.isArray(data)
    ? data.filter(isPublicSerializedAvailabilityCountRow)
    : [];
  return new Map(
    counts.map((row) => [
      `${row.product_id}:${row.variant_id ?? 'null'}`,
      row.public_available_units,
    ])
  );
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { message, details } = error as Record<string, unknown>;
  return [message, details].some(
    (value) => typeof value === 'string' && value.includes('TimeoutError')
  );
}

/**
 * Fetches counts with 1,000-row pagination (preventing PostgREST cap truncation
 * when a product batch spans > 1,000 stocked variants), one intentional timeout
 * retry, and no SDK retry storm.
 */
export async function fetchPublicSerializedAvailabilityCounts(
  supabase: SupabaseClient,
  merchantId: string,
  productIds: string[],
  branchId?: string
): Promise<unknown> {
  let supportsRange = false;
  const buildPageQuery = (offset: number) => {
    const rpcQuery = supabase.rpc(
      'get_public_serialized_variant_availability_counts',
      {
        p_merchant_id: merchantId,
        p_product_ids: productIds,
        p_branch_id: branchId || null,
      }
    );
    supportsRange =
      typeof rpcQuery.order === 'function' &&
      typeof rpcQuery.range === 'function';
    const pagedQuery = supportsRange
      ? rpcQuery
          .order('product_id', { ascending: true })
          .order('variant_id', { ascending: true })
          .range(offset, offset + PUBLIC_SERIALIZED_COUNTS_PAGE_SIZE - 1)
      : rpcQuery;
    const typedQuery = pagedQuery.overrideTypes<unknown, { merge: false }>();

    return typeof typedQuery.retry === 'function'
      ? typedQuery.retry(false)
      : typedQuery;
  };

  const fetchSinglePage = async (offset: number) => {
    let { data, error } = await buildPageQuery(offset);
    if (isTimeoutError(error)) {
      ({ data, error } = await buildPageQuery(offset));
    }
    if (error) {
      throw error;
    }
    return data;
  };

  const firstPage = await fetchSinglePage(0);
  if (
    !supportsRange ||
    !Array.isArray(firstPage) ||
    firstPage.length < PUBLIC_SERIALIZED_COUNTS_PAGE_SIZE
  ) {
    return firstPage;
  }

  const allRows: unknown[] = [...firstPage];
  for (
    let offset = PUBLIC_SERIALIZED_COUNTS_PAGE_SIZE;
    ;
    offset += PUBLIC_SERIALIZED_COUNTS_PAGE_SIZE
  ) {
    const nextPage = await fetchSinglePage(offset);
    if (!Array.isArray(nextPage) || nextPage.length === 0) {
      break;
    }
    allRows.push(...nextPage);
    if (nextPage.length < PUBLIC_SERIALIZED_COUNTS_PAGE_SIZE) {
      break;
    }
  }
  return allRows;
}
