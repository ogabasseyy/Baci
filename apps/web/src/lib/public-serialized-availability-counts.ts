import type { SupabaseClient } from '@supabase/supabase-js';

export const PUBLIC_SERIALIZED_COUNTS_BATCH_SIZE = 200;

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

/** Fetches counts with one intentional timeout retry and no SDK retry storm. */
export async function fetchPublicSerializedAvailabilityCounts(
  supabase: SupabaseClient,
  merchantId: string,
  productIds: string[],
  branchId?: string
): Promise<unknown> {
  const fetchCounts = () => {
    const query = supabase
      .rpc('get_public_serialized_variant_availability_counts', {
        p_merchant_id: merchantId,
        p_product_ids: productIds,
        p_branch_id: branchId || null,
      })
      .overrideTypes<unknown, { merge: false }>();

    return typeof query.retry === 'function' ? query.retry(false) : query;
  };

  let { data, error } = await fetchCounts();
  if (isTimeoutError(error)) {
    ({ data, error } = await fetchCounts());
  }
  if (error) {
    throw error;
  }
  return data;
}
