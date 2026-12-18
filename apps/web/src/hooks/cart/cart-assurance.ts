import {
  type AssurancePlanId,
  computeAssuranceFeeForItem,
} from '@baci/shared/insurance';
import type { CartItem } from '@/hooks/cart/cart-types';

export function toggleCartItemAssurance(
  items: CartItem[],
  cartItemId: string
): CartItem[] {
  return items.map((item) =>
    item.cartItemId === cartItemId
      ? { ...item, hasAssurance: !item.hasAssurance }
      : item
  );
}

export function selectCartItemAssurancePlan(
  items: CartItem[],
  cartItemId: string,
  planId: AssurancePlanId
): CartItem[] {
  return items.map((item) =>
    item.cartItemId === cartItemId
      ? { ...item, hasAssurance: true, assurancePlanId: planId }
      : item
  );
}

export function calculateCartItemAssuranceCost(
  item: CartItem,
  unitPrice: number,
  quantity: number,
  defaultRate: number
): number {
  if (!item.hasAssurance) return 0;
  if (item.assurancePlanId) {
    return computeAssuranceFeeForItem({
      unitPrice,
      quantity,
      planId: item.assurancePlanId,
    });
  }
  return unitPrice * quantity * (item.assuranceRate ?? defaultRate);
}

export function calculateCartTotalWithAssurance(
  cart: CartItem[],
  defaultRate: number
): number {
  try {
    return cart.reduce((total, item) => {
      const rawPrice = item.negotiatedPrice ?? item.price;
      const price =
        typeof rawPrice === 'number' && !Number.isNaN(rawPrice) ? rawPrice : 0;
      const quantity =
        typeof item.quantity === 'number' && !Number.isNaN(item.quantity)
          ? item.quantity
          : 0;
      const itemTotal = price * quantity;
      const assuranceCost = calculateCartItemAssuranceCost(
        item,
        price,
        quantity,
        defaultRate
      );
      return total + itemTotal + assuranceCost;
    }, 0);
  } catch (e) {
    console.error('Error calculating cartTotal:', e);
    return 0;
  }
}
