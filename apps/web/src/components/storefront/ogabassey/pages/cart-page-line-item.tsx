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
import { Check, Minus, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import type { CartItem } from '@/hooks/cart';
import {
  getCartItemCheckoutUnitPrice,
  isQuizVoucherCartItem,
} from '@/lib/checkout/cart-entitlement-sanitizer';
import { DEFAULT_ASSURANCE_RATE } from '@/lib/checkout/constants';
import { asRoute } from '@/lib/routes';
import { getCartItemConditionBadge } from '../components/cart-item-condition-badge';
import { CartVariantDetails } from '../components/cart-variant-details';
import { cleanUsableImage } from '../components/category-recent-carousel-images';
import { CartAssuranceRow } from './cart-assurance-row';
import { CartPageNegotiationIcon } from './cart-page-negotiation-icon';

interface CartPageLineItemProps {
  conditionPreset?: ProductConditionLabelPreset;
  hasPriceNegotiation: boolean;
  isFirstItem?: boolean;
  item: CartItem;
  merchantSlug?: string;
  onOpenItemNegotiation: (item: CartItem) => void;
  onRemove: (cartItemId: string) => void;
  onSelectAssurancePlan?: (cartItemId: string, planId: AssurancePlanId) => void;
  onToggleAssurance?: (cartItemId: string) => void;
  onUpdateQuantity: (cartItemId: string, quantity: number) => void;
  productHref: string;
  shippingInsuranceEnabled?: boolean;
}

export function CartPageLineItem({
  conditionPreset,
  hasPriceNegotiation,
  isFirstItem = false,
  item,
  merchantSlug,
  onOpenItemNegotiation,
  onRemove,
  onSelectAssurancePlan,
  onToggleAssurance,
  onUpdateQuantity,
  productHref,
  shippingInsuranceEnabled = false,
}: CartPageLineItemProps) {
  const isQuizGift = isQuizVoucherCartItem(item);
  const priceToUse = getCartItemCheckoutUnitPrice(item);
  const itemQuantity =
    typeof item.quantity === 'number' && !Number.isNaN(item.quantity)
      ? item.quantity
      : 0;
  const itemTotal = priceToUse * itemQuantity;
  const assuranceRate = item.assuranceRate ?? DEFAULT_ASSURANCE_RATE;
  const assuranceRateLabel = `${Number((assuranceRate * 100).toFixed(2))}%`;
  const assuranceInput = {
    name: item.name,
    brand: item.brand,
    category: item.category ?? item.categories?.name ?? null,
    categorySlug: item.category_slug ?? item.categories?.slug ?? null,
    price: priceToUse,
    isQuizGift,
  };
  const showAssuranceControl =
    Boolean(item.hasAssurance) ||
    (Boolean(shippingInsuranceEnabled) &&
      !isAccessoryOrGiftItem(assuranceInput) &&
      isAssuranceEligibleItem(assuranceInput));
  const assuranceCost = item.hasAssurance
    ? item.assurancePlanId
      ? computeAssuranceFeeForItem({
          unitPrice: priceToUse,
          quantity: itemQuantity,
          planId: item.assurancePlanId,
        })
      : itemTotal * assuranceRate
    : 0;
  const isLaptop = isLaptopAssuranceItem(assuranceInput);
  const itemIsNegotiable = isProductNegotiable({
    brand: item.brand,
    name: item.name,
  });

  const conditionBadge = getCartItemConditionBadge(item, conditionPreset);
  const trimmedImage = item.image?.trim() || '';
  const hasRealImage = Boolean(cleanUsableImage(trimmedImage));
  const shouldPrioritizeImage = isFirstItem && hasRealImage;

  return (
    <div className="ogabassey-cart-page__line">
      <div className="ogabassey-cart-page__line-main">
        <Link
          href={asRoute(productHref)}
          className="ogabassey-cart-page__image ogabassey-product-card-image-surface"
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
            src={trimmedImage || '/placeholder.png'}
            alt={item.name}
            fill
            preload={shouldPrioritizeImage}
            loading={shouldPrioritizeImage ? 'eager' : 'lazy'}
            fetchPriority={shouldPrioritizeImage ? 'high' : undefined}
            sizes="(max-width: 767px) 88px, 120px"
            onError={(event) => {
              event.currentTarget.onerror = null;
              event.currentTarget.src = '/placeholder.png';
            }}
          />
        </Link>

        <div className="ogabassey-cart-page__details">
          <Link href={asRoute(productHref)}>
            <h2 className="ogabassey-cart-page__name">
              {item.name}
            </h2>
          </Link>

          <CartVariantDetails
            item={item}
            presentation="chips"
            className="ogabassey-cart-page__variants"
          />
        </div>

        <button
          type="button"
          onClick={() => onRemove(item.cartItemId)}
          className="ogabassey-cart-page__remove"
          aria-label={`Remove ${item.name} from cart`}
        >
          <Trash2 size={16} />
        </button>
      </div>

      <div className="ogabassey-cart-page__line-total">
        <div className="ogabassey-cart-page__quantity">
          <button
            type="button"
            onClick={() => onUpdateQuantity(item.cartItemId, itemQuantity - 1)}
            disabled={itemQuantity <= 1}
            aria-label={`Decrease quantity for ${item.name}`}
          >
            <Minus size={14} />
          </button>
          <span>{itemQuantity}</span>
          <button
            type="button"
            onClick={() => onUpdateQuantity(item.cartItemId, itemQuantity + 1)}
            disabled={isQuizGift}
            aria-label={`Increase quantity for ${item.name}`}
          >
            <Plus size={14} />
          </button>
        </div>

        <div className="ogabassey-cart-page__price">
          {isQuizGift ? (
            <div className="ogabassey-cart-page__accent">Free gift</div>
          ) : item.negotiatedPrice ? (
            <div className="flex flex-col items-end">
              <span className="ogabassey-cart-page__previous-price">
                ₦{((item.price || 0) * item.quantity).toLocaleString()}
              </span>
              <span className="ogabassey-cart-page__accent">
                ₦{(itemTotal || 0).toLocaleString()}
              </span>
            </div>
          ) : (
            <div>₦{(itemTotal || 0).toLocaleString()}</div>
          )}
        </div>
      </div>

      {(showAssuranceControl || (hasPriceNegotiation && !isQuizGift)) && (
        <fieldset
          aria-label="Product extras"
          className="ogabassey-cart-page__line-actions"
        >
          {/* An assured line keeps its removal control even when the
            setting is off, so the fee stays removable pre-checkout. */}
          {showAssuranceControl &&
            (merchantSlug === 'ogabassey' ? (
              <CartAssuranceRow
                hasAssurance={item.hasAssurance}
                assuranceCost={assuranceCost}
                assuranceRateLabel={assuranceRateLabel}
                cartItemId={item.cartItemId}
                unitPrice={priceToUse}
                quantity={itemQuantity}
                isLaptop={isLaptop}
                selectedPlanId={item.assurancePlanId}
                onToggle={onToggleAssurance}
                onSelectPlan={onSelectAssurancePlan}
              />
            ) : (
              <label>
                <span className="relative flex items-center mt-0.5">
                  <input
                    type="checkbox"
                    checked={item.hasAssurance || false}
                    onChange={() => onToggleAssurance?.(item.cartItemId)}
                    className="peer sr-only"
                  />
                  <span
                    className="ogabassey-cart-page__switch"
                    aria-hidden="true"
                  />
                </span>
                <span className="flex flex-col">
                  <span className="ogabassey-cart-page__assurance-title">
                    <ShieldCheck size={12} className="text-store-primary" />
                    Order Protection
                  </span>
                  <span className="ogabassey-cart-page__assurance-description">
                    {item.hasAssurance ? (
                      <>
                        Standard Shipping Protection
                        <span className="ml-1 font-bold ogabassey-cart-page__accent">
                          +₦{(assuranceCost || 0).toLocaleString('en-NG')}
                        </span>
                      </>
                    ) : (
                      `Safety & Shipping Coverage (+${assuranceRateLabel})`
                    )}
                  </span>
                </span>
              </label>
            ))}

          {hasPriceNegotiation && !isQuizGift && (
            <div className="flex items-center gap-2">
              {item.negotiationStatus === 'accepted' ? (
                <div className="ogabassey-cart-page__option ogabassey-cart-page__accent">
                  <Check size={12} strokeWidth={3} />
                  <span>
                    Matched @ ₦{(item.negotiatedPrice || 0).toLocaleString()}
                  </span>
                </div>
              ) : itemIsNegotiable ? (
                <button
                  type="button"
                  onClick={() => onOpenItemNegotiation(item)}
                  className="ogabassey-cart-page__secondary ogabassey-cart-page__accent"
                >
                  <CartPageNegotiationIcon size={14} />
                  <span>Negotiate</span>
                </button>
              ) : (
                <div className="ogabassey-cart-page__option">
                  <Check size={12} strokeWidth={3} />
                  <span>Best price</span>
                </div>
              )}
            </div>
          )}
        </fieldset>
      )}
    </div>
  );
}
