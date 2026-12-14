import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { createMyCoverClient } from '@/lib/mycover';
import { pollRequestOnceOrTwice } from './insurance-activation-provider';
import {
  type BaseMerchantPolicyRow,
  type MerchantPurchaseItemResult,
  markMerchantClaimFailed,
  persistActiveMerchantPolicy,
} from './insurance-purchase-persistence';

/**
 * Resumes an existing merchant-owned processing (or metadata-incomplete active)
 * attempt by polling its stored request ID instead of issuing another purchase.
 */
export async function resumeExistingMerchantPurchase({
  supabase,
  myCover,
  basePolicyRow,
  existingReferenceId,
  requestId,
  orderId,
  itemId,
}: {
  supabase: SupabaseClient;
  myCover: NonNullable<ReturnType<typeof createMyCoverClient>>;
  basePolicyRow: BaseMerchantPolicyRow;
  existingReferenceId: string;
  requestId: string;
  orderId: string;
  itemId: string;
}): Promise<MerchantPurchaseItemResult> {
  try {
    const polled = await pollRequestOnceOrTwice(myCover, requestId);
    if (polled.state === 'completed') {
      return await persistActiveMerchantPolicy({
        supabase,
        basePolicyRow: {
          ...basePolicyRow,
          mycover_reference_id: existingReferenceId,
        },
        policy: polled.policy,
        orderId,
        itemId,
      });
    }
    if (polled.state === 'failed') {
      await markMerchantClaimFailed({
        supabase,
        referenceId: existingReferenceId,
        orderId,
        merchantId: basePolicyRow.merchant_id,
        errorMessage: polled.reason,
      });
      return { success: false, error: polled.reason, itemId };
    }
    return { success: true, status: 'processing', requestId, itemId };
  } catch (error) {
    logger.warn({
      message: 'Failed polling existing MyCover merchant purchase request',
      error,
      orderId,
      itemId,
      requestId,
    });
    return {
      success: false,
      status: 'processing',
      requestId,
      error:
        'Insurance purchase is still processing at MyCover. Please check again shortly.',
      itemId,
    };
  }
}
