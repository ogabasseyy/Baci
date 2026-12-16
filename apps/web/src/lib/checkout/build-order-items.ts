import {
  type AssurancePlanId,
  computeAssuranceFeeForItem,
} from '@baci/shared/insurance';
import { DEFAULT_ASSURANCE_RATE } from '@/lib/checkout/constants';

type CheckoutOrderItemCondition = 'new' | 'used' | 'open_box' | 'refurbished';

export interface CheckoutOrderItemInput {
  id: string | number;
  product_id?: string | number;
  condition?: CheckoutOrderItemCondition;
  name: string;
  quantity: number;
  price: number;
  negotiatedPrice?: number;
  image?: string;
  image_url?: string;
  variantId?: string;
  offerId?: string;
  variantAttributes?: Record<string, string>;
  selectedColor?: string;
  selectedStorage?: string;
  hasAssurance?: boolean;
  assurancePlanId?: AssurancePlanId;
  assuranceRate?: number;
  quizAwardId?: string;
  quizVoucherToken?: string;
  /** Confirmed shared-cart line id; absent for legacy lines. */
  serverLineId?: string | null;
}

export interface CheckoutOrderItem {
  condition?: CheckoutOrderItemCondition;
  cart_line_id?: string;
  product_id: string;
  name: string;
  quantity: number;
  price: number;
  value: number;
  image?: string;
  image_url?: string;
  variantId?: string;
  offer_id?: string;
  variantAttributes: Record<string, string>;
  voucher_award_id?: string;
  voucher_token?: string;
  has_assurance: boolean;
  assurance_plan_id?: AssurancePlanId;
  assurance_fee: number;
}

export function buildCheckoutOrderItems(
  cart: CheckoutOrderItemInput[]
): CheckoutOrderItem[] {
  return cart.flatMap((item) => {
    const effectivePrice = item.negotiatedPrice ?? item.price;
    const variantAttributes = { ...(item.variantAttributes ?? {}) };
    const hasQuizVoucher = Boolean(item.quizAwardId && item.quizVoucherToken);
    const checkoutPrice = hasQuizVoucher ? 0 : effectivePrice;

    if (item.selectedColor && !variantAttributes.color) {
      variantAttributes.color = item.selectedColor;
    }

    if (item.selectedStorage && !variantAttributes.storage) {
      variantAttributes.storage = item.selectedStorage;
    }

    const serverLineId =
      typeof item.serverLineId === 'string' && item.serverLineId.trim()
        ? item.serverLineId.trim()
        : undefined;
    const hasAssurance = item.hasAssurance || false;
    // Shared-cart checkouts bind each submitted item 1:1 to its commerce_cart_lines row
    // by cart_line_id + quantity; splitting happens inside create_storefront_order_with_cart_binding
    // after cart-binding validation so bound orders do not fail with cart_checkout_stale.
    const splitUnits =
      !serverLineId && hasAssurance && item.quantity > 1
        ? Math.max(1, Math.trunc(item.quantity))
        : 1;
    const unitQuantity = splitUnits > 1 ? 1 : item.quantity;

    const entry: CheckoutOrderItem = {
      condition: item.condition,
      ...(serverLineId ? { cart_line_id: serverLineId } : {}),
      product_id: String(item.product_id ?? item.id),
      name: item.name,
      quantity: unitQuantity,
      price: checkoutPrice,
      value: checkoutPrice * unitQuantity,
      image: item.image,
      image_url: item.image_url,
      variantId: item.variantId,
      offer_id: item.offerId,
      variantAttributes,
      ...(hasQuizVoucher
        ? {
            voucher_award_id: item.quizAwardId,
            voucher_token: item.quizVoucherToken,
          }
        : {}),
      has_assurance: hasAssurance,
      ...(hasAssurance && item.assurancePlanId
        ? { assurance_plan_id: item.assurancePlanId }
        : {}),
      assurance_fee: hasAssurance
        ? item.assurancePlanId
          ? computeAssuranceFeeForItem({
              unitPrice: checkoutPrice,
              quantity: unitQuantity,
              planId: item.assurancePlanId,
            })
          : checkoutPrice *
            unitQuantity *
            (item.assuranceRate ?? DEFAULT_ASSURANCE_RATE)
        : 0,
    };

    return Array.from({ length: splitUnits }, () => ({
      ...entry,
      variantAttributes: { ...entry.variantAttributes },
    }));
  });
}
