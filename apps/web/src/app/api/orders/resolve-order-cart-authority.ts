import type { SupabaseClient } from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';
import { resolveSharedCartOrderAuthority } from '@/lib/cart/order-route-binding';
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

export function resolveOrderCartAuthority(
  input: ResolveOrderCartAuthorityInput
) {
  return resolveSharedCartOrderAuthority(
    input.request,
    input.sharedCart,
    input.merchantId,
    async () => {
      const access = await getMerchantServerCartAccess(
        input.supabase,
        input.merchantId
      );
      // Intentionally trades checkout availability for cart-authority integrity
      // on unbound requests presenting stale cart cookies during a `merchants`
      // lookup failure so `SHARED_CART_BINDING_REQUIRED` cannot be bypassed.
      return access.error ? true : access.allowed;
    },
    {
      paymentMethod: input.paymentMethod,
      requireRecoveryProof: input.requireRecoveryProof,
      userId: input.userId,
    }
  );
}
