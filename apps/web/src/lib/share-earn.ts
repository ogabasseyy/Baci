import type { DiscountResult } from '@/components/storefront/checkout/discount-code-input';
import { OGABASSEY_URL } from '@/config/ogabassey';

export function giftHandle(code?: string | null) {
  return /^@[a-z][a-z0-9_]{2,17}$/i.test(code ?? '')
    ? (code?.slice(1).toUpperCase() ?? null)
    : null;
}
export function shareMessage(handle: string) {
  return `Get a free accessory with an eligible purchase at Ogabassey. Apply @${handle} at checkout. I earn a commission. ${OGABASSEY_URL}/r/${handle.toLowerCase()}`;
}
export async function previewGift(
  merchant: string,
  handle: string,
  products: string[],
  lookup: (args: {
    p_merchant: string;
    p_handle: string;
    p_products: string[];
  }) => PromiseLike<{ data: unknown; error: unknown }>
): Promise<DiscountResult> {
  const { data, error } = await lookup({
    p_merchant: merchant,
    p_handle: handle,
    p_products: products,
  });
  const gift = !error && typeof data === 'string' && data;
  return {
    valid: Boolean(gift),
    code: `@${handle}`,
    discount_type: 'fixed',
    discount_value: 0,
    discount_amount: 0,
    ...(gift
      ? {
          description: `Free ${gift} from @${handle}. Your friend earns a commission. Return the gift with the device.`,
        }
      : { error: 'This gift code is unavailable for this cart or account.' }),
  };
}
