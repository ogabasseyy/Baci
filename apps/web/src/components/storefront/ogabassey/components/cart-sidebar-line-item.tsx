'use client';

import {
  type AssurancePlanId,
  computeAssuranceFeeForItem,
  isAccessoryOrGiftItem,
  isAssuranceEligibleItem,
  isLaptopAssuranceItem,
} from '@baci/shared/insurance';
import {
  isProductNegotiable,
  type ProductConditionLabelPreset,
} from '@baci/shared/lib';
import {
  Check,
  HandCoins,
  Minus,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';

import Link from 'next/link';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import type { CartItem } from '@/hooks/cart';
import {
  getCartItemCheckoutUnitPrice,
  isQuizVoucherCartItem,
} from '@/lib/checkout/cart-entitlement-sanitizer';
import { DEFAULT_ASSURANCE_RATE } from '@/lib/checkout/constants';
import { asRoute } from '@/lib/routes';
import { getStorefrontProductHref } from '@/lib/storefront-product-href';
import { CartAssuranceRow } from '../pages/cart-assurance-row';
import { getCartItemConditionBadge } from './cart-item-condition-badge';
import { CartVariantDetails } from './cart-variant-details';

export function CartSidebarLineItem({
  item,
  basePath,
  conditionPreset,
  hasPriceNegotiation,
  cartMerchantContextMatches,
  merchantSlug,
  shippingInsuranceEnabled,
  onRemove,
  onUpdateQuantity,
  onNegotiate,
  onSelectAssurancePlan,
  onToggleAssurance,
}: {
  item: CartItem;
  basePath: string | undefined;
  conditionPreset?: ProductConditionLabelPreset;
  hasPriceNegotiation: boolean;
  cartMerchantContextMatches: boolean;
  merchantSlug?: string;
  shippingInsuranceEnabled?: boolean;
  onRemove: (cartItemId: string) => void;
  onUpdateQuantity: (cartItemId: string, quantity: number) => void;
  onNegotiate: (item: CartItem) => void;
  onSelectAssurancePlan?: (cartItemId: string, planId: AssurancePlanId) => void;
  onToggleAssurance?: (cartItemId: string) => void;
}) {
  const productHref = asRoute(getStorefrontProductHref(item, basePath || ''));
  const isQuizGift = isQuizVoucherCartItem(item);
  const priceToUse = getCartItemCheckoutUnitPrice(item);
  const itemTotal = priceToUse * item.quantity;
  const assuranceRate = item.assuranceRate ?? DEFAULT_ASSURANCE_RATE;
  const assuranceRateLabel = `${Number((assuranceRate * 100).toFixed(2))}%`;
  const assuranceCost = item.hasAssurance
    ? item.assurancePlanId
      ? computeAssuranceFeeForItem({
          unitPrice: priceToUse,
          quantity: item.quantity,
          planId: item.assurancePlanId,
        })
      : itemTotal * assuranceRate
    : itemTotal * assuranceRate;
  const assuranceInput = {
    name: item.name,
    brand: item.brand,
    category: item.category ?? item.categories?.name ?? null,
    categorySlug: item.category_slug ?? item.categories?.slug ?? null,
    price: priceToUse,
    isQuizGift,
  };
  const isLaptop = isLaptopAssuranceItem(assuranceInput);
  const showAssuranceControl =
    Boolean(item.hasAssurance) ||
    (Boolean(shippingInsuranceEnabled) &&
      !isAccessoryOrGiftItem(assuranceInput) &&
      isAssuranceEligibleItem(assuranceInput));

  const conditionBadge = getCartItemConditionBadge(item, conditionPreset);

  return (
    <div className="ogab-cart-drawer__line">
      <Link
        href={productHref}
        className="ogab-cart-drawer__image ogabassey-product-card-image-surface"
        tabIndex={-1}
      >
          {conditionBadge && (
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute top-1 left-1 z-10 px-1.5 py-0.5 rounded-full text-[10px] leading-none font-bold uppercase tracking-wider shadow-2xs ${conditionBadge.badgeClassName}`}
            >
              {conditionBadge.label}
            </span>
          )}
        <CdnFormatImage
          src={item.image || '/placeholder.png'}
          alt={item.name}
          fill
          sizes="80px"
          className="object-contain mix-blend-multiply p-1"
          onError={(e) => {
            e.currentTarget.onerror = null;
            e.currentTarget.src = '/placeholder.png';
          }}
        />
      </Link>
      <div className="min-w-0">
        <div>
          <div className="flex items-start justify-between gap-1">
            <Link
              href={productHref}
              className="ogab-cart-drawer__name self-center"
            >
              {item.name}
            </Link>
            <button
              type="button"
              onClick={() => onRemove(item.cartItemId)}
              className="ogab-cart-drawer__icon -mt-1 -mr-1"
              aria-label="Remove item"
            >
              <Trash2 size={16} />
            </button>
          </div>

          <CartVariantDetails item={item} presentation="chips" className="ogab-cart-drawer__muted" />
        </div>

        {/* BOTTOM ROW: Quantity/Negotiate (Left) | Price (Right) */}
        <div className="ogab-cart-drawer__line-action-row">
          <div className="flex flex-col gap-3">
            {/* Quantity */}
            <div className="ogab-cart-drawer__quantity">
              <button
                type="button"
                onClick={() =>
                  onUpdateQuantity(item.cartItemId, item.quantity - 1)
                }
                className="ogab-cart-drawer__step"
                disabled={item.quantity <= 1 || isQuizGift}
                aria-label="Decrease quantity"
              >
                <Minus size={12} />
              </button>
              <span className="w-6 text-center text-xs font-medium">
                {item.quantity}
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdateQuantity(item.cartItemId, item.quantity + 1)
                }
                className="ogab-cart-drawer__step"
                disabled={isQuizGift}
                aria-label="Increase quantity"
              >
                <Plus size={12} />
              </button>
            </div>

            {/* Negotiation - Bottom Left */}
            {hasPriceNegotiation &&
              !isQuizGift &&
              (item.negotiationStatus === 'accepted' ? (
                <div className="ogab-cart-drawer__accent flex w-fit items-center gap-1 text-xs font-semibold">
                  <Check size={10} strokeWidth={3} />
                  <span>
                    Matched @ ₦{item.negotiatedPrice?.toLocaleString()}
                  </span>
                </div>
              ) : isProductNegotiable({
                  brand: item.brand,
                  name: item.name,
                }) ? (
                <button
                  type="button"
                  onClick={() => onNegotiate(item)}
                  className="ogab-cart-drawer__accent flex min-h-11 items-center gap-1.5 text-xs font-semibold hover:underline"
                >
                  <HandCoins size={14} />
                  <span>Negotiate</span>
                </button>
              ) : (
                <div className="ogab-cart-drawer__muted flex w-fit items-center gap-1 text-xs font-semibold">
                  <Check size={10} strokeWidth={3} />
                  <span>Best price</span>
                </div>
              ))}
          </div>

          <div className="text-right pb-0.5">
            {isQuizGift ? (
              <div className="ogab-cart-drawer__accent font-bold text-sm">
                Free gift
              </div>
            ) : item.negotiatedPrice ? (
              <div className="flex flex-col items-end">
                <span className="ogab-cart-drawer__muted text-xs line-through">
                  ₦{(item.price * item.quantity).toLocaleString()}
                </span>
                <span className="ogab-cart-drawer__accent font-bold text-sm">
                  ₦{itemTotal.toLocaleString()}
                </span>
              </div>
            ) : (
              <div className="font-bold text-sm">
                ₦{itemTotal.toLocaleString()}
              </div>
            )}
          </div>
        </div>
      </div>
      {/* Assurance/Insurance Toggle: a line that already carries
            assurance keeps its removal control even when the merchant
            has since disabled the setting, so the fee can never be
            charged without a pre-checkout opt-out. */}
      {cartMerchantContextMatches && showAssuranceControl && (
          <div className="ogab-cart-drawer__assurance">
            {merchantSlug === 'ogabassey' ? (
              <CartAssuranceRow
                hasAssurance={item.hasAssurance}
                assuranceCost={assuranceCost}
                assuranceRateLabel={assuranceRateLabel}
                cartItemId={item.cartItemId}
                unitPrice={priceToUse}
                quantity={item.quantity}
                isLaptop={isLaptop}
                selectedPlanId={item.assurancePlanId}
                onToggle={onToggleAssurance}
                onSelectPlan={onSelectAssurancePlan}
              />
            ) : (
              <label className="flex items-start gap-2 cursor-pointer group">
                <span className="relative flex items-center mt-0.5">
                  <input
                    type="checkbox"
                    checked={item.hasAssurance || false}
                    onChange={() => onToggleAssurance?.(item.cartItemId)}
                    className="peer sr-only"
                  />
                  <span className="block w-9 h-5 bg-store-background-text/20 peer-focus:outline-hidden peer-focus:ring-2 peer-focus:ring-store-primary rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-store-primary-text after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-store-background after:border-store-border after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-store-primary" />
                </span>
                <span className="flex-1">
                  <span className="flex justify-between items-center">
                    <span className="text-xs font-bold flex items-center gap-1.5">
                      <ShieldCheck size={12} className="text-store-primary" />
                      Order Protection
                    </span>
                    {item.hasAssurance && (
                      <span className="text-xs font-bold">
                        +₦{assuranceCost.toLocaleString('en-NG')}
                      </span>
                    )}
                  </span>
                  <span className="ogab-cart-drawer__muted block text-xs leading-tight mt-0.5">
                    {item.hasAssurance
                      ? 'Standard Shipping Protection'
                      : `Safety & Shipping Coverage (+${assuranceRateLabel})`}
                  </span>
                </span>
              </label>
            )}
          </div>
        )}
    </div>
  );
}
