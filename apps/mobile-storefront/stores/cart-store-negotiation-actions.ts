import type { StoreApi } from 'zustand';
import { isNativeLineAssuranceEligible } from './cart-assurance-default';
import { clearGroupNegotiation } from './cart-store-selectors';
import type { CartState } from './cart-store-state';
import {
  forwardSharedCartWrite,
  type SharedCartLineAssuranceMeta,
} from './shared-cart-writer';

/** Per-line and cart-wide negotiated-price actions for the local cart. */
export function createCartNegotiationActions(
  set: StoreApi<CartState>['setState'],
  get: StoreApi<CartState>['getState']
): Pick<
  CartState,
  'applyNegotiatedPrice' | 'applyCartWideNegotiation' | 'clearNegotiatedPrice'
> {
  return {
    applyNegotiatedPrice: (id, negotiatedPrice) => {
      const target = get().items.find((item) => item.id === id);
      const shouldDisableAssurance = Boolean(
        target?.hasAssurance &&
          !isNativeLineAssuranceEligible(target, negotiatedPrice)
      );
      const forwarded = forwardSharedCartWrite({
        type: 'negotiate',
        id,
        price: negotiatedPrice,
      });
      if (forwarded) {
        if (shouldDisableAssurance) {
          forwardSharedCartWrite({
            type: 'assurance',
            id,
            hasAssurance: false,
            expectedNegotiatedUnitPriceMinor: Math.round(negotiatedPrice * 100),
          });
        }
        return;
      }
      set((state) => {
        const base = state.cartWideNegotiationActive
          ? clearGroupNegotiation(state.items)
          : state.items;
        return {
          items: base.map((item) => {
            if (item.id !== id) return item;
            const eligible = isNativeLineAssuranceEligible(
              item,
              negotiatedPrice
            );
            return {
              ...item,
              negotiatedPrice,
              negotiationStatus: 'accepted' as const,
              hasAssurance: Boolean(item.hasAssurance) && eligible,
              assurancePendingSetting: eligible
                ? item.assurancePendingSetting
                : undefined,
            };
          }),
          cartWideNegotiationActive: false,
        };
      });
    },

    applyCartWideNegotiation: (newTotal) => {
      const lineAssuranceMeta: Record<string, SharedCartLineAssuranceMeta> = {};
      for (const item of get().items) {
        lineAssuranceMeta[item.id] = {
          brand: item.brand,
          category: item.category,
          category_slug: item.category_slug,
          name: item.name,
        };
      }
      const forwarded = forwardSharedCartWrite({
        type: 'negotiate_group',
        total: newTotal,
        ...(Object.keys(lineAssuranceMeta).length > 0
          ? { lineAssuranceMeta }
          : {}),
      });
      if (forwarded) return;
      const { items } = get();
      const currentTotal = items.reduce((sum, item) => {
        const price = item.negotiatedPrice ?? item.price;
        return sum + price * item.quantity;
      }, 0);

      if (currentTotal <= 0) return;
      const ratio = newTotal / currentTotal;

      set((state) => ({
        items: state.items.map((item) => {
          const currentPrice = item.negotiatedPrice ?? item.price;
          const nextPrice = Math.round(currentPrice * ratio);
          const eligible = isNativeLineAssuranceEligible(item, nextPrice);
          return {
            ...item,
            negotiatedPrice: nextPrice,
            negotiationStatus: 'accepted' as const,
            hasAssurance: Boolean(item.hasAssurance) && eligible,
            assurancePendingSetting: eligible
              ? item.assurancePendingSetting
              : undefined,
          };
        }),
        cartWideNegotiationActive: true,
      }));
    },

    clearNegotiatedPrice: (id) => {
      const forwarded = forwardSharedCartWrite({
        type: 'clear_negotiation',
        id,
      });
      if (forwarded) return;
      set((state) => ({
        items: state.items.map((item) =>
          item.id === id
            ? {
                ...item,
                negotiatedPrice: undefined,
                negotiationStatus: undefined,
              }
            : item
        ),
        cartWideNegotiationActive: false,
      }));
    },
  };
}
