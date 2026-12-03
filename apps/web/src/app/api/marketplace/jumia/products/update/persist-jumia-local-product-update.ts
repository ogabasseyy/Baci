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
    const { error } = await supabase
      .from('jumia_product_mappings')
      .update({
        updated_at: updatedAt,
        ...(isActive !== undefined && { is_active: isActive }),
      })
      .in('id', mappingIds)
      .eq('merchant_id', merchantId);
    if (!error) return null;
    logger.error({ message: 'Local mapping update failed', error });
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
