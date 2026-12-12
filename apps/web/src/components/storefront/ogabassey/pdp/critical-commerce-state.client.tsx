'use client';

import { SHARED_CART_MAX_QUANTITY_PER_LINE } from '@baci/shared/cart';
import {
  resolveVariantDisplaySelection,
  resolveVariantSelection,
} from '@baci/shared/lib/product-default-variant';
import { useEffect, useState } from 'react';
import { canonicalizeVariantAxis } from '@/components/storefront/ogabassey/variant-attributes';
import { useCart } from '@/hooks/cart';
import { completeCriticalSelectionChange } from './complete-critical-selection-change';
import { useCriticalAddToCartBlocker } from './critical-add-to-cart-blocker.client';
import { useCriticalCommerceCartActions } from './critical-commerce-cart-actions.client';
import { useCriticalRouteOfferState } from './critical-commerce-route-offer';
import {
  DEFAULT_CRITICAL_PRICE_CURRENCY,
  getVariantAxesWithMultipleOptions,
  normalizeCriticalVariantProduct,
} from './critical-commerce-selection';
import {
  OgabasseyPdpCriticalCommerceContext,
  type OgabasseyPdpCriticalCommerceProviderProps,
  OgabasseyPdpCriticalQuerySyncContext,
} from './critical-commerce-state-context.client';
import { resolveMissingCriticalVariantAxes } from './critical-missing-variant-axes';
import { getRenderableCriticalVariantAxes } from './critical-variant-selector-options';
import { useCriticalCommerceQuerySync } from './use-critical-commerce-query-sync.client';

export {
  useOgabasseyPdpCriticalCommerce,
  useOptionalOgabasseyPdpCriticalCommerce,
} from './critical-commerce-state-context.client';

type ProductInput = OgabasseyPdpCriticalCommerceProviderProps['cartProduct'];
type AxisOptions = Record<string, string[]>;
const emptyAxes: string[] = [];
const emptyOptions: AxisOptions = {};

function buildVariantModel(
  cartProduct: ProductInput,
  variantAxes: string[],
  variantAxisOptions: AxisOptions
) {
  const selectionCartProduct = normalizeCriticalVariantProduct(
    cartProduct,
    variantAxisOptions
  );
  const variants = selectionCartProduct.variants || [];
  const renderableVariantAxes = getRenderableCriticalVariantAxes(
    variantAxes,
    variants,
    variantAxisOptions
  );
  const requiredVariantAxes = getVariantAxesWithMultipleOptions(variants);
  const hiddenRequiredVariantAxes = requiredVariantAxes.filter(
    (axis) => !renderableVariantAxes.includes(axis)
  );
  return {
    selectionCartProduct,
    variants,
    renderableVariantAxes,
    requiredVariantAxes,
    hiddenRequiredVariantAxes,
  };
}

// Cart hydration and query updates share the same immutable product props.
// Keep only the latest axis configuration per product object, never by SKU ID.
const models = new WeakMap<
  ProductInput,
  {
    axes: string[];
    options: AxisOptions;
    model: ReturnType<typeof buildVariantModel>;
  }
>();

function getVariantModel(
  product: ProductInput,
  axes: string[],
  options: AxisOptions
) {
  const entry = models.get(product);
  if (entry?.axes === axes && entry.options === options) return entry.model;
  const model = buildVariantModel(product, axes, options);
  models.set(product, { axes, options, model });
  return model;
}

export function OgabasseyPdpCriticalCommerceProvider({
  awaitingQuerySelectionSync = false,
  cartProduct,
  children,
  currency = DEFAULT_CRITICAL_PRICE_CURRENCY,
  initialVariantSelection,
  initialOfferId,
  routeOfferMissing = false,
  variantAxes = emptyAxes,
  variantAxisOptions = emptyOptions,
  variantCount,
}: OgabasseyPdpCriticalCommerceProviderProps) {
  const {
    selectionCartProduct,
    variants,
    renderableVariantAxes,
    requiredVariantAxes,
    hiddenRequiredVariantAxes,
  } = getVariantModel(cartProduct, variantAxes, variantAxisOptions);
  const {
    applyUserAttributeSelection,
    defaultVariantSelection,
    effectiveOfferId,
    effectiveRouteOfferMissing,
    explicitSelectedAxes,
    handleQuerySelectionSync,
    isQuerySelectionPending,
    selectedAttributes,
    selectedVariantId,
  } = useCriticalCommerceQuerySync({
    awaitingQuerySelectionSync,
    initialOfferId,
    initialVariantSelection,
    renderableVariantAxes,
    requiredVariantAxes,
    routeOfferMissing,
    selectionCartProduct,
    variantAxisOptions,
    variants,
  });

  const selectedVariantCondition = selectedAttributes.condition;
  const resolverSelectedAttributes = Object.fromEntries(
    Object.entries(selectedAttributes).filter(([axis]) => axis !== 'condition')
  );
  const purchasableVariantSelection = selectionCartProduct.has_variants
    ? resolveVariantSelection(selectionCartProduct, {
        attributes: resolverSelectedAttributes,
        condition: selectedVariantCondition,
        variantId: selectedVariantId,
      })
    : null;
  const requiresVariantSelection =
    renderableVariantAxes.length > 0 || hiddenRequiredVariantAxes.length > 0;
  const effectivePurchasableVariantSelection =
    purchasableVariantSelection ??
    (requiresVariantSelection ? null : defaultVariantSelection);
  const selectedVariantSelection =
    effectivePurchasableVariantSelection ??
    (selectionCartProduct.has_variants
      ? (resolveVariantDisplaySelection(selectionCartProduct, {
          attributes: resolverSelectedAttributes,
          condition: selectedVariantCondition,
          variantId: selectedVariantId,
        }) ?? defaultVariantSelection)
      : null);
  const {
    activeRouteOffer,
    dismissRouteOffer,
    productForCart,
    routeOfferMissingActive,
  } = useCriticalRouteOfferState({
    routeOfferMissing: effectiveRouteOfferMissing,
    initialOfferId: effectiveOfferId,
    selectionCartProduct,
    selectedVariantSelection,
    hasPurchasableVariantSelection: Boolean(
      effectivePurchasableVariantSelection
    ),
    selectedCondition: selectedVariantCondition,
  });
  const { missingHiddenRequiredVariantAxes, missingRenderableVariantAxes } =
    resolveMissingCriticalVariantAxes({
      explicitSelectedAxes,
      hiddenRequiredVariantAxes,
      renderableVariantAxes,
      resolvedVariant: purchasableVariantSelection?.variant,
      selectedAttributes,
      variants,
    });
  const hasRequiredVariantSelection = missingRenderableVariantAxes.length === 0;
  const hasRequiredHiddenVariantSelection =
    missingHiddenRequiredVariantAxes.length === 0;
  const missingHiddenRequiredVariantAxisKey =
    missingHiddenRequiredVariantAxes.join('|');
  const hasPurchasableVariantSelection =
    !selectionCartProduct.has_variants ||
    Boolean(effectivePurchasableVariantSelection);
  const hasExactVariantSelection =
    hasRequiredVariantSelection &&
    hasRequiredHiddenVariantSelection &&
    hasPurchasableVariantSelection;
  const { awaitingTenantBinding = false, sharedCartEnabled = false } =
    useCart();
  const stockLimit = productForCart.manage_stock
    ? Math.max(
        0,
        typeof productForCart.stock === 'number' ? productForCart.stock : 0
      )
    : null;
  const maxQuantity = sharedCartEnabled
    ? stockLimit === null
      ? SHARED_CART_MAX_QUANTITY_PER_LINE
      : Math.min(stockLimit, SHARED_CART_MAX_QUANTITY_PER_LINE)
    : stockLimit;
  const [quantity, setQuantity] = useState(maxQuantity === 0 ? 0 : 1);
  const [previousMaxQuantity, setPreviousMaxQuantity] = useState(maxQuantity);

  useEffect(() => {
    if (
      process.env.NODE_ENV !== 'development' ||
      !missingHiddenRequiredVariantAxisKey
    ) {
      return;
    }

    console.warn(
      '[Ogabassey PDP] Missing hidden required variant selection.',
      {
        axes: missingHiddenRequiredVariantAxisKey.split('|'),
        productId: selectionCartProduct.id,
      }
    );
  }, [missingHiddenRequiredVariantAxisKey, selectionCartProduct.id]);

  if (previousMaxQuantity !== maxQuantity) {
    setPreviousMaxQuantity(maxQuantity);
    setQuantity((current) => {
      if (maxQuantity === null) {
        return Math.max(1, current);
      }

      if (maxQuantity === 0) {
        return 0;
      }

      return Math.min(Math.max(1, current), maxQuantity);
    });
  }

  const canAddToCart =
    !isQuerySelectionPending &&
    !awaitingTenantBinding &&
    hasRequiredVariantSelection &&
    hasRequiredHiddenVariantSelection &&
    hasPurchasableVariantSelection &&
    !routeOfferMissingActive &&
    quantity >= 1 &&
    (maxQuantity === null || (maxQuantity > 0 && quantity <= maxQuantity));

  const {
    handleAddToCart: submitAddToCart,
    handleDecrementCartQuantity,
    handleIncrementCartQuantity,
    isAtMinCartQuantity,
    quantityInCart,
  } = useCriticalCommerceCartActions({
    activeRouteOffer,
    canAddToCart,
    effectivePurchasableVariantSelection,
    hasExactVariantSelection,
    isQuerySelectionPending,
    maxQuantity,
    productForCart,
    quantity,
  });
  const activeQuantity = quantityInCart > 0 ? quantityInCart : quantity;
  const isAtMaxQuantity =
    maxQuantity !== null && activeQuantity >= maxQuantity;
  const { clearAddToCartBlockedAttempt, ...addToCartControls } =
    useCriticalAddToCartBlocker({
      canAddToCart,
      maxQuantity,
      missingAxes: missingRenderableVariantAxes,
      missingHiddenAxes: missingHiddenRequiredVariantAxes,
      querySelectionPending: isQuerySelectionPending,
      routeOfferMissingActive,
      submitAddToCart,
      tenantBindingPending: awaitingTenantBinding,
      visibleAxes: renderableVariantAxes,
    });

  function handleAttributeSelection(axis: string, value: string) {
    const normalizedAxis = canonicalizeVariantAxis(axis);
    if (!normalizedAxis) {
      return;
    }
    if (normalizedAxis === 'condition') {
      dismissRouteOffer();
    }

    const nextSelection = completeCriticalSelectionChange(
      selectionCartProduct,
      { ...selectedAttributes, [normalizedAxis]: value.trim() },
      normalizedAxis,
      hiddenRequiredVariantAxes,
      renderableVariantAxes,
      variantAxisOptions
    );

    clearAddToCartBlockedAttempt();
    applyUserAttributeSelection(nextSelection, [
      normalizedAxis,
      ...hiddenRequiredVariantAxes.filter((hiddenAxis) =>
        Boolean(nextSelection[hiddenAxis]?.trim())
      ),
    ]);
  }

  return (
    <OgabasseyPdpCriticalQuerySyncContext.Provider
      value={handleQuerySelectionSync}
    >
      <OgabasseyPdpCriticalCommerceContext.Provider
        value={{
          ...addToCartControls,
          canAddToCart,
          currency,
          explicitSelectedAxes,
          handleAttributeSelection,
          handleDecrementCartQuantity,
          handleIncrementCartQuantity,
          isAtMaxQuantity,
          isAtMinCartQuantity,
          isQuerySelectionPending,
          maxQuantity,
          productForCart,
          quantity,
          quantityInCart,
          renderableVariantAxes,
          routeOfferMissingActive,
          selectedAttributes,
          resolvedVariant: purchasableVariantSelection?.variant,
          setQuantity,
          variantAxisOptions,
          variantCount,
          variants,
        }}
      >
        {children}
      </OgabasseyPdpCriticalCommerceContext.Provider>
    </OgabasseyPdpCriticalQuerySyncContext.Provider>
  );
}
