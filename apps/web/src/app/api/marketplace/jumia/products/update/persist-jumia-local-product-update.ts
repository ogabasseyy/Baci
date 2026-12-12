import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { IntegrationScopedMapping } from '@/lib/jumia/product-mapping-scope';
import { logger } from '@/lib/logger';

type StatusMapping = Pick<
  IntegrationScopedMapping,
  | 'id'
  | 'jumia_sku'
  | 'jumia_product_id'
  | 'is_active'
  | 'update_token'
  | 'updated_at'
>;

/** A successful status claim establishes the baseline for a following price feed. */
export async function persistJumiaLocalProductUpdate({
  supabase,
  merchantId,
  productId,
  shopId,
  marketplaceKey,
  mappings,
  updatedAt,
  isActive,
  acceptedStatusFeedId,
}: {
  supabase: SupabaseClient;
  merchantId: string;
  productId: string;
  shopId: string;
  marketplaceKey: string;
  mappings: readonly StatusMapping[];
  updatedAt: string;
  isActive?: boolean;
  acceptedStatusFeedId?: string;
}): Promise<
  { ok: true; statusToken?: string } | { ok: false; response: Response }
> {
  let superseded = false;
  try {
    if (isActive !== undefined) {
      const { data, error } = await supabase.rpc(
        'apply_jumia_product_status_updates',
        {
          p_merchant_id: merchantId,
          p_product_id: productId,
          p_shop_id: shopId,
          p_marketplace_key: marketplaceKey,
          p_is_active: isActive,
          p_updated_at: updatedAt,
          p_targets: mappings.map((mapping) => ({
            id: mapping.id,
            jumia_sku: mapping.jumia_sku,
            jumia_product_id: mapping.jumia_product_id,
            expected_token: mapping.update_token,
            expected_active: mapping.is_active,
            expected_updated_at: mapping.updated_at,
          })),
        }
      );
      const receipt = z.uuidv4().safeParse(data);
      if (!error && receipt.success)
        return { ok: true, statusToken: receipt.data };
      superseded = error?.code === '40001';
    } else if (!acceptedStatusFeedId) {
      // Legacy price-only touch must not claim a token before price acceptance.
      const { error } = await supabase
        .from('jumia_product_mappings')
        .update({ updated_at: updatedAt })
        .in(
          'id',
          mappings.map(({ id }) => id)
        )
        .eq('merchant_id', merchantId);
      if (!error) return { ok: true };
    }
  } catch {
    // A lost RPC receipt is not evidence that either write is safe to repeat.
  }
  logger.warn({ message: 'Local Jumia mapping update failed', superseded });
  const response = acceptedStatusFeedId
    ? NextResponse.json({
        success: false,
        feedIds: [acceptedStatusFeedId],
        errors: [
          'Jumia accepted the status feed but local status could not be saved. Reconcile the accepted feed before retrying.',
        ],
      })
    : NextResponse.json(
        {
          error: superseded
            ? 'Jumia mappings changed. Refresh before retrying.'
            : 'Failed to update local mapping',
        },
        { status: superseded ? 409 : 500 }
      );
  return { ok: false, response };
}
