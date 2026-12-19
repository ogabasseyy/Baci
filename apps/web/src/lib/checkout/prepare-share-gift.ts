import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { roundCurrency } from '@/lib/immediate-order/order-item-primitives';
import { giftHandle } from '@/lib/share-earn';

export async function prepareShareGift({
  supabase,
  merchantSlug,
  merchantId,
  requestedDiscountCode,
  notes,
  source,
  hasVoucherItem,
  requestedSavingsRedemption,
  bankCardOfferRequested,
  negotiatedDiscount,
  payOnDelivery,
  hasCommittedOrder,
  items,
  currency,
}: {
  supabase: Pick<SupabaseClient, 'rpc'>;
  merchantSlug?: string | null;
  merchantId: string;
  requestedDiscountCode: string | null;
  notes?: string | null;
  source?: string | null;
  hasVoucherItem: boolean;
  requestedSavingsRedemption: boolean;
  bankCardOfferRequested: boolean;
  negotiatedDiscount: number;
  payOnDelivery: boolean;
  hasCommittedOrder: boolean;
  items: readonly { product_id?: string; price: number; quantity: number }[];
  currency: string;
}): Promise<
  | { handle: string | null; response?: never }
  | { response: NextResponse; handle?: never }
> {
  if (notes?.startsWith('Share & Earn @')) {
    return {
      response: NextResponse.json(
        { error: 'Use the gift code field.' },
        { status: 400 }
      ),
    };
  }
  const handle =
    merchantSlug === 'ogabassey' ? giftHandle(requestedDiscountCode) : null;
  if (
    handle &&
    (hasVoucherItem ||
      requestedSavingsRedemption ||
      bankCardOfferRequested ||
      notes ||
      source !== 'online_store' ||
      negotiatedDiscount > 0)
  ) {
    return {
      response: NextResponse.json(
        {
          code: 'discount_code_not_eligible',
          error: 'Gift code cannot be combined with this order.',
        },
        { status: 400 }
      ),
    };
  }
  // The order RPC verifies the request hash on replay. A committed order
  // must not depend on the gift still being offered.
  if (handle && payOnDelivery && !hasCommittedOrder) {
    const { data: eligible, error } = await supabase.rpc(
      'share_gift_pod_eligible',
      {
        p_merchant: merchantId,
        p_products: items.map((item) => item.product_id),
        p_subtotal: roundCurrency(
          items.reduce((sum, item) => sum + item.price * item.quantity, 0)
        ),
        p_currency: currency,
      }
    );
    if (error || eligible !== true) {
      return {
        response: NextResponse.json(
          {
            code: 'discount_code_not_eligible',
            error: error
              ? 'Unable to verify pay on delivery. Try again.'
              : 'Choose another payment method or remove the gift code to pay on delivery.',
          },
          { status: error ? 503 : 400 }
        ),
      };
    }
  }
  return { handle };
}
