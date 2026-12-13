'use client';

import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useContext,
} from 'react';
import type { CurrencyConfig } from '@/lib/currency';
import type { Product as CartProduct } from '@/lib/products';
import type { CriticalAddToCartBlocker } from './critical-add-to-cart-blocker';
import type {
  CriticalCartProduct,
  CriticalCartProductInput,
} from './critical-cart-product';
import type { InitialCriticalVariantSelection } from './critical-commerce-selection';

export interface OgabasseyPdpCriticalCommerceProviderProps {
  /**
   * True while a sibling Suspense query synchronizer streams URL ?offer_id
   * or ?variant_id params after the static critical shell mounts. Purchase
   * actions stay gated until query sync delivers its initial state.
   */
  awaitingQuerySelectionSync?: boolean;
  cartProduct: CriticalCartProductInput;
  children: ReactNode;
  currency?: CurrencyConfig;
  initialVariantSelection?: InitialCriticalVariantSelection;
  /**
   * Validated ?offer_id from the route (names one of cartProduct's
   * offers): prices the critical buy box from the exact advertised
   * offer and forwards it into the cart add.
   */
  initialOfferId?: string | null;
  /**
   * Exact-match missing flag for ?offer_id: purchase stays blocked
   * until the shopper picks a condition, mirroring the full PDP.
   */
  routeOfferMissing?: boolean;
  variantAxes?: string[];
  variantAxisOptions?: Record<string, string[]>;
  variantCount: number;
}

export interface OgabasseyPdpCriticalCommerceState {
  /** True once the shopper tapped Add to cart while it was blocked. */
  /** Blocked Add to cart taps since the last option choice. */
  addToCartBlockedAttempt: number;
  /** Why Add to cart is blocked; null when the selection is buyable. */
  addToCartBlocker: CriticalAddToCartBlocker | null;
  canAddToCart: boolean;
  currency: CurrencyConfig;
  explicitSelectedAxes: string[];
  handleAddToCart: (event?: { currentTarget: Element }) => void;
  handleAttributeSelection: (axis: string, value: string) => void;
  handleDecrementCartQuantity: () => void;
  handleIncrementCartQuantity: () => void;
  isAtMaxQuantity: boolean;
  isAtMinCartQuantity: boolean;
  isQuerySelectionPending?: boolean;
  maxQuantity: number | null;
  productForCart: CartProduct;
  quantity: number;
  /**
   * Units of this exact selection already in the cart (via the shared
   * merge matcher, so it always agrees with the add target). The
   * assurance note shows only for fresh adds: merged adds keep the
   * stored line choice.
   */
  quantityInCart: number;
  renderableVariantAxes: string[];
  routeOfferMissingActive: boolean;
  selectedAttributes: Record<string, string>;
  resolvedVariant?: NonNullable<CriticalCartProduct['variants']>[number];
  setQuantity: Dispatch<SetStateAction<number>>;
  variantAxisOptions: Record<string, string[]>;
  variantCount: number;
  variants: CriticalCartProduct['variants'];
}

export interface OgabasseyPdpCriticalQuerySelectionSync {
  canonicalReset?: boolean;
  initialVariantSelection?: InitialCriticalVariantSelection;
  initialOfferId?: string | null;
  /** Marks query selection synchronization as pending while the next route streams. */
  pending?: boolean;
  routeOfferMissing?: boolean;
}

export const OgabasseyPdpCriticalQuerySyncContext = createContext<
  ((selection: OgabasseyPdpCriticalQuerySelectionSync) => void) | null
>(null);

export const OgabasseyPdpCriticalCommerceContext =
  createContext<OgabasseyPdpCriticalCommerceState | null>(null);

export function useOgabasseyPdpCriticalCommerce() {
  const context = useContext(OgabasseyPdpCriticalCommerceContext);
  if (!context) {
    throw new Error(
      'Ogabassey PDP critical commerce components must be rendered inside OgabasseyPdpCriticalCommerceProvider.'
    );
  }

  return context;
}

export function useOptionalOgabasseyPdpCriticalCommerce() {
  return useContext(OgabasseyPdpCriticalCommerceContext);
}
