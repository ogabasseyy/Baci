'use client';

import type { AssurancePlanId } from '@baci/shared/insurance';
import type { ProductConditionLabelPreset } from '@baci/shared/lib/product-condition';
import { ShoppingBag, Truck } from 'lucide-react';
import Link from 'next/link';
import type { RefObject } from 'react';
import type { CartItem } from '@/hooks/cart';
import { asRoute } from '@/lib/routes';
import { CartSidebarLineItem } from './cart-sidebar-line-item';

interface CartSidebarBodyProps {
  basePath: string | undefined;
  cartHref: string;
  cartMerchantContextMatches: boolean;
  closeRef: RefObject<HTMLButtonElement | null>;
  conditionPreset?: ProductConditionLabelPreset;
  displayCart: CartItem[];
  hasPriceNegotiation: boolean;
  merchantSlug: string | undefined;
  onClose: () => void;
  onNegotiate: (item: CartItem) => void;
  onRemove: (id: string) => void;
  onSelectAssurancePlan?: (id: string, planId: AssurancePlanId) => void;
  onToggleAssurance?: (id: string) => void;
  onUpdateQuantity: (id: string, quantity: number) => void;
  podItemsCount: number;
  podMode: string;
  shippingInsuranceEnabled: boolean | undefined;
}

export function CartSidebarBody({
  basePath,
  cartHref,
  cartMerchantContextMatches,
  closeRef,
  conditionPreset,
  displayCart,
  hasPriceNegotiation,
  merchantSlug,
  onClose,
  onNegotiate,
  onRemove,
  onSelectAssurancePlan,
  onToggleAssurance,
  onUpdateQuantity,
  podItemsCount,
  podMode,
  shippingInsuranceEnabled,
}: CartSidebarBodyProps) {
  return (
    <div className="ogab-cart-drawer__body">
      {displayCart.length === 0 ? (
        <div className="ogab-cart-drawer__empty">
          <span className="ogab-cart-drawer__bag">
            <ShoppingBag aria-hidden="true" size={25} />
          </span>
          <h3 className="text-lg font-bold">Your cart is empty</h3>
          <p className="ogab-cart-drawer__muted text-sm">
            Add an item to your cart and it will appear here.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="ogab-cart-drawer__secondary"
          >
            Start Shopping
          </button>
        </div>
      ) : (
        <>
          {podMode === 'split' && (
            <div className="rounded-xl border border-store-primary/25 bg-store-primary/10 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-store-background-text">
              <div className="flex items-center gap-2 min-w-0">
                <Truck
                  size={15}
                  className="text-store-primary shrink-0"
                  aria-hidden="true"
                />
                <span className="font-medium truncate">
                  {podItemsCount}{' '}
                  {podItemsCount === 1 ? 'item qualifies' : 'items qualify'} for
                  Pay on Delivery
                </span>
              </div>
              <Link
                href={asRoute(cartHref)}
                onClick={onClose}
                className="font-bold text-store-primary hover:underline shrink-0"
              >
                Split in Cart
              </Link>
            </div>
          )}
          <ul className="ogab-cart-drawer__lines">
            {displayCart.map((item) => (
              <li key={item.cartItemId}>
                <CartSidebarLineItem
                  item={item}
                  basePath={basePath}
                  conditionPreset={conditionPreset}
                  hasPriceNegotiation={hasPriceNegotiation}
                  cartMerchantContextMatches={cartMerchantContextMatches}
                  merchantSlug={merchantSlug}
                  shippingInsuranceEnabled={shippingInsuranceEnabled}
                  onRemove={(id) => {
                    closeRef.current?.focus();
                    onRemove(id);
                  }}
                  onUpdateQuantity={onUpdateQuantity}
                  onNegotiate={onNegotiate}
                  onSelectAssurancePlan={onSelectAssurancePlan}
                  onToggleAssurance={onToggleAssurance}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
