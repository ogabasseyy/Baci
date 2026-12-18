import type { CartErrorCode } from '@baci/shared/cart';
import type { AssurancePlanId } from '@baci/shared/insurance';
import type { SantaWishOffer } from '@baci/shared/lib/santa-wish-offer';
import type { ReactNode } from 'react';
import type { Product } from '@/lib/products';
import type { ExperienceCartHostPort } from './shared-cart-experience-runtime';

/**
 * Link markers for a shared-cart display line. `serverLineId` is the
 * stable id once the server confirms the line; `pendingTempId` marks
 * an optimistic line whose command has not reconciled yet. Temp lines
 * never persist: storage strips the marker on save and drops it on load.
 */
export interface SharedCartLineMarkers {
  serverLineId?: string | null;
  pendingTempId?: string | null;
  /** True when the line is confirmed but its catalog details failed to load. */
  hydrationFailed?: boolean;
  /** Persisted catalog status for confirmed lines. Older cache entries omit it. */
  catalogPlaceholder?: boolean;
}

export type SharedCartDisplayItem = CartItem & SharedCartLineMarkers;

export type SharedCartSyncStatus = 'synced' | 'pending' | 'retrying' | 'error';

export type SharedCartImportStatus =
  | 'none'
  | 'pending'
  | 'done'
  | 'skipped'
  | 'failed';

export interface CartItem extends Product {
  quantity: number;
  variantId?: string;
  variantAttributes?: Record<string, string>;
  cartItemId: string;
  /** Unique to a locally added line, including after remove and re-add. */
  cartLineInstanceId?: string;
  selectedColor?: string;
  selectedColorValue?: string;
  secondaryColor?: string;
  secondaryColorValue?: string;
  selectedStorage?: string;
  condition?: 'new' | 'used' | 'open_box' | 'refurbished';
  offerId?: string;
  negotiatedPrice?: number;
  negotiationStatus?: 'none' | 'pending' | 'accepted' | 'rejected';
  cartDiscount?: number;
  quizAwardId?: string;
  quizVoucherToken?: string;
  hasAssurance?: boolean;
  assurancePlanId?: AssurancePlanId;
  assuranceRate?: number;
  isSantaOffer?: boolean;
  santaOfferId?: string;
}

type SantaCartOffer = SantaWishOffer & {
  /** Reports whether the shared cart confirmed the quoted price. */
  onSettled?: (outcome: AddToCartOutcome) => void;
};

// Local acknowledgement only. Symbols never enter the cart request or storage.
export const verifiedCartReceipt = Symbol('verifiedCartReceipt');
export interface AddToCartOptions {
  [verifiedCartReceipt]?: () => void;
  variantId?: string;
  variantAttributes?: Record<string, string>;
  color?: string;
  colorValue?: string;
  secondaryColor?: string;
  secondaryColorValue?: string;
  storage?: string;
  condition?: string;
  /**
   * Exact condition-offer id that priced this add. Two offers can
   * canonicalize to the same condition (used vs uk_used), so the condition
   * alone cannot identify the line; `generateCartItemId` folds this into
   * the line id via its extra-attribute loop.
   */
  offerId?: string;
  quizAwardId?: string;
  quizVoucherToken?: string;
  platform?: string;
  hasAssurance?: boolean;
  santaOffer?: SantaCartOffer;
  [key: string]:
    | string
    | boolean
    | Record<string, string>
    | SantaCartOffer
    | undefined;
}

/**
 * Whether an addToCart call changed the cart. Stock-cap rejections and
 * guard rejections (out-of-stock, missing variant) leave the cart
 * untouched; callers gate success effects (toasts, upsells, analytics)
 * on this instead of assuming the add landed.
 */
export type AddToCartOutcome = 'applied' | 'rejected';

export interface CartContextType {
  experienceCommandPort?: ExperienceCartHostPort;
  cart: CartItem[];
  /** Lines owned by this tab, excluding sibling previews. */
  ownCart?: CartItem[];
  merchantSlug: string | null;
  addToCart: (
    product: Product,
    quantity?: number,
    options?: AddToCartOptions
  ) => AddToCartOutcome;
  removeFromCart: (cartItemIdOrProductId: string, variantId?: string) => void;
  updateQuantity: (
    cartItemIdOrProductId: string,
    quantity: number,
    variantId?: string
  ) => void;
  clearCart: () => void;
  completeOxygenPurchasedLines?: (
    merchantSlug: string,
    lines: import('./oxygen-cart-completion').OxygenPurchasedCartLine[]
  ) => void;
  setMerchantSlug: (slug: string) => void;
  cartCount: number;
  cartTotal: number;
  totalItems: number;
  subtotal: number;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;
  applyNegotiatedPrice?: (cartItemId: string, newPrice: number) => void;
  applyCartWideNegotiation?: (newTotal: number) => void;
  clearNegotiatedPrice?: (cartItemId: string) => void;
  /** True while a cart-wide (group) negotiation is applied. */
  cartWideNegotiationActive?: boolean;
  toggleAssurance?: (cartItemId: string) => void;
  selectAssurancePlan?: (cartItemId: string, planId: AssurancePlanId) => void;
  lastAddedProduct: Product | null;
  showUpsell: boolean;
  dismissUpsell: () => void;
  hasSmartCartPro: boolean;
  isHydrated: boolean;
  /** True while the storefront shell is still binding tenant mutations. */
  awaitingTenantBinding?: boolean;
  /** Present only when the provider delegates to the shared server cart. */
  sharedCartEnabled?: boolean;
  /** Account linking additionally requires the accounts enrollment. */
  sharedCartAccountsEnabled?: boolean;
  /**
   * Authoritative cart identity for checkout binding. Null until the
   * shared snapshot is adopted; absent in legacy mode.
   */
  sharedCartRef?: { cartId: string; version: number } | null;
  /** Refetches the authoritative snapshot; absent in legacy mode. */
  refreshSharedCart?: () => Promise<void>;
  /** Ensures a delegated cart session exists for trusted host integrations. */
  ensureSharedCartSession?: () => Promise<
    import('./shared-cart-hook-support').EnsureCartResult
  >;
  /** Last-confirmed-plus-pending sync state; absent in legacy mode. */
  syncStatus?: SharedCartSyncStatus;
  /** Last sync failure code, cleared on the next success. */
  syncError?: CartErrorCode | null;
  /** Re-sends the head of the pending queue with its original retry key. */
  retryPendingSync?: () => void;
  /** Explicitly discards the saved device import and keeps the canonical cart. */
  discardLegacyImport?: () => void;
  /** Import warnings such as `import_capacity_exceeded`. */
  importWarnings?: string[];
  /** Initial device-cart import lifecycle state, when delegated. */
  importStatus?: SharedCartImportStatus;
  /** Legacy-import lines blocked on an explicit offer choice. */
  importConflicts?: import('@baci/shared/cart').CartMergeConflict[];
  /** Applies the shopper's per-line choices and retries the import. */
  resolveImportConflicts?: (
    resolutions: import('@baci/shared/cart').CartMergeResolution[]
  ) => void;
}

export interface StorefrontCartProviderProps {
  /**
   * True while the layout shell is still resolving the storefront tenant.
   * Defers storage hydration and blocks mutations until a tenant slug binds.
   */
  awaitingTenantBinding?: boolean;
  children: ReactNode;
  enableSmartCartPro?: boolean;
  merchantSlug?: string | null;
  deferValidationUntilIdle?: boolean;
  validationActivationTimeoutMs?: number;
  /**
   * Enrolled merchant identity for shared-cart delegation. The server frame
   * evaluates enrollment; the provider delegates only while the active slug
   * matches the enrolled merchant. Null/flag-missing means legacy local cart.
   */
  merchantId?: string | null;
  sharedCartEnabled?: boolean;
  sharedCartAccountsEnabled?: boolean;
  sharedCartRealtimeEnabled?: boolean;
}
