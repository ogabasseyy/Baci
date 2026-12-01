import type { SupabaseClient } from '@supabase/supabase-js';
import { type NextRequest, NextResponse } from 'next/server';
import { parseRequestedMerchantId } from '@/app/api/branches/branch-route-utils';
import {
  getMerchantForApiRequest,
  type MerchantContext,
} from '@/lib/get-merchant-for-api-request';
import { requireProductCreationAccess } from '@/lib/merchant-feature-gates';

export async function resolveCreateProductMerchant(
  request: NextRequest,
  supabase: SupabaseClient,
  userId: string,
  status?: string
): Promise<
  | { merchantContext: MerchantContext; response: null }
  | { merchantContext: null; response: NextResponse }
> {
  const requestedMerchant = parseRequestedMerchantId(request);
  if (requestedMerchant.response) {
    return { merchantContext: null, response: requestedMerchant.response };
  }

  const merchantContext = requestedMerchant.merchantId
    ? await getMerchantForApiRequest(supabase, userId, {
        requestedMerchantId: requestedMerchant.merchantId,
      })
    : await getMerchantForApiRequest(supabase, userId);

  if (!merchantContext) {
    return {
      merchantContext: null,
      response: NextResponse.json(
        { error: 'Merchant not found' },
        { status: 404 }
      ),
    };
  }

  if (status !== 'archived') {
    const productLimitResponse = await requireProductCreationAccess(
      supabase,
      merchantContext.merchantId
    );
    if (productLimitResponse) {
      return { merchantContext: null, response: productLimitResponse };
    }
  }

  return { merchantContext, response: null };
}
