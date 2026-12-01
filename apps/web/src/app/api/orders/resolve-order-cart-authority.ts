import type { SupabaseClient } from '@supabase/supabase-js';
import { type NextRequest, NextResponse } from 'next/server';
import { resolveSharedCartOrderAuthority } from '@/lib/cart/order-route-binding';
import { logger } from '@/lib/logger';
import { getMerchantServerCartAccess } from '@/lib/merchant-server-cart-access';
import type { OrderCreateInput } from '@/schemas/orders';

export interface ResolveOrderCartAuthorityInput {
  merchantId: string;
  paymentMethod: string;
  request: NextRequest;
  requireRecoveryProof: boolean;
  sharedCart: OrderCreateInput['shared_cart'];
  supabase: SupabaseClient;
  userId: string | null;
}

class ServerCartAccessLookupError extends Error {}

export async function resolveOrderCartAuthority(
  input: ResolveOrderCartAuthorityInput
) {
  try {
    return await resolveSharedCartOrderAuthority(
      input.request,
      input.sharedCart,
      input.merchantId,
      async () => {
        const access = await getMerchantServerCartAccess(
          input.supabase,
          input.merchantId
        );
        if (access.error) {
          logger.error({
            error: access.error,
            merchantId: input.merchantId,
            message:
              'Failed to verify server-cart enrollment during order creation',
          });
          throw new ServerCartAccessLookupError(
            'Server-cart enrollment lookup failed'
          );
        }
        return access.allowed;
      },
      {
        paymentMethod: input.paymentMethod,
        requireRecoveryProof: input.requireRecoveryProof,
        userId: input.userId,
      }
    );
  } catch (error) {
    if (error instanceof ServerCartAccessLookupError) {
      return {
        ok: false as const,
        response: NextResponse.json(
          {
            code: 'TEMPORARILY_UNAVAILABLE',
            error: 'Unable to verify cart session right now. Please try again.',
          },
          { status: 503 }
        ),
      };
    }
    throw error;
  }
}
