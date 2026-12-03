import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';

/** Status feeds target every ready variant; submitted prices stay SKU-scoped. */
export async function persistJumiaLocalProductUpdate({
  supabase,
  merchantId,
  mappingIds,
  updatedAt,
  isActive,
  acceptedStatusFeedId,
}: {
  supabase: SupabaseClient;
  merchantId: string;
  mappingIds: string[];
  updatedAt: string;
  isActive?: boolean;
  acceptedStatusFeedId?: string;
}): Promise<Response | null> {
  try {
    const values = {
      updated_at: updatedAt,
      ...(isActive !== undefined && { is_active: isActive }),
    };
    const mappings = supabase.from('jumia_product_mappings');
    const update = acceptedStatusFeedId
      ? mappings.update(values, { count: 'exact' })
      : mappings.update(values);
    const scopedMappingIds = acceptedStatusFeedId
      ? [...new Set(mappingIds)]
      : mappingIds;
    const { error, count } = await update
      .in('id', scopedMappingIds)
      .eq('merchant_id', merchantId);
    if (error) {
      logger.error({ message: 'Local mapping update failed', error });
    } else if (
      !acceptedStatusFeedId ||
      (scopedMappingIds.length > 0 && count === scopedMappingIds.length)
    ) {
      return null;
    } else {
      logger.warn({
        message:
          'Local mapping update count did not match accepted status scope',
        expected_count: scopedMappingIds.length,
        updated_count: count,
      });
    }
  } catch (error) {
    if (!acceptedStatusFeedId) throw error;
    logger.error({
      message: 'Local mapping update failed after status acceptance',
    });
  }
  return acceptedStatusFeedId
    ? NextResponse.json({
        success: false,
        feedIds: [acceptedStatusFeedId],
        errors: [
          'Jumia accepted the status feed but local status could not be saved. Reconcile the accepted feed before retrying.',
        ],
      })
    : NextResponse.json(
        { error: 'Failed to update local mapping' },
        { status: 500 }
      );
}
