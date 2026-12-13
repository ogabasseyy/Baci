'use client';

import type { Route } from 'next';
import { resolveVariantSelection } from '@baci/shared/lib/product-default-variant';
import { getVariantConnectivityDisclosure } from '@/lib/storefront-variant-disclosure';
import type { CriticalCartProductInput } from './critical-cart-product';
import {
  formatCriticalPrice,
  type InitialCriticalVariantSelection,
} from './critical-commerce-selection';
import { RouteOfferMissingNotice } from '../pages/product-details-page/route-offer-missing-notice';
import {
  OgabasseyPdpCriticalCommerceControls,
  type OgabasseyPdpCriticalCommerceControlsProps,
} from './critical-commerce-controls.client';
import {
  OgabasseyPdpCriticalCommerceProvider,
  useOgabasseyPdpCriticalCommerce,
} from './critical-commerce-state.client';
import { OgabasseyPdpCriticalVariantSelectors } from './critical-variant-selectors.client';
import { ProductFixedOptions } from './product-fixed-options';

export { OgabasseyPdpCriticalCommerceControls } from './critical-commerce-controls.client';
export {
  OgabasseyPdpCriticalCommerceConditionFact,
  OgabasseyPdpCriticalConditionBadge,
} from './critical-commerce-condition.client';
export { OgabasseyPdpCriticalQuerySync } from './critical-commerce-query-sync.client';
export {
  OgabasseyPdpCriticalCommerceProvider,
  useOgabasseyPdpCriticalCommerce,
  useOptionalOgabasseyPdpCriticalCommerce,
} from './critical-commerce-state.client';

interface OgabasseyPdpCriticalCommerceClientProps {
  cartHref: Route;
  cartProduct: CriticalCartProductInput;
  initialVariantSelection?: InitialCriticalVariantSelection;
  initialOfferId?: string | null;
  routeOfferMissing?: boolean;
  productName: string;
  variantAxes?: string[];
  variantAxisOptions?: Record<string, string[]>;
  variantCount: number;
}

export function OgabasseyPdpCriticalCommerceSummary({
  initialPrice,
}: {
  initialPrice?: { amount: number; label: string };
} = {}) {
  const {
    currency,
    handleAttributeSelection,
    productForCart,
    renderableVariantAxes,
    routeOfferMissingActive,
    selectedAttributes,
    resolvedVariant,
    variantAxisOptions,
    variants,
  } = useOgabasseyPdpCriticalCommerce();
  const selectedVariant = resolvedVariant ??
    (variants && variants.length > 0
      ? resolveVariantSelection(
          { ...productForCart, variants },
          { attributes: selectedAttributes }
        )?.variant ??
        variants.find((variant) =>
          Object.entries(selectedAttributes).every(
            ([key, value]) => !value || variant.attributes?.[key] === value
          )
        )
      : null);
  const connectivityDisclosure = getVariantConnectivityDisclosure(
    selectedVariant ?? {
      id: '',
      attributes: selectedAttributes,
    }
  );

  return (
    <>
      {routeOfferMissingActive ? <RouteOfferMissingNotice /> : null}
      {connectivityDisclosure ? (
        <p role="note">{connectivityDisclosure}</p>
      ) : null}
      <div data-ogabassey-pdp-price>
        <span data-ogabassey-pdp-price-live>
          {initialPrice && initialPrice.amount === productForCart.price
            ? initialPrice.label
            : formatCriticalPrice(productForCart.price, currency)}
        </span>
      </div>
      <ProductFixedOptions variants={variants} selectableAxes={renderableVariantAxes} />
      <div data-ogabassey-pdp-summary-variant-slot>
        <OgabasseyPdpCriticalVariantSelectors
          onAttributeSelection={handleAttributeSelection}
          renderableVariantAxes={renderableVariantAxes}
          selectedAttributes={selectedAttributes}
          variantAxisOptions={variantAxisOptions}
          variants={variants}
        />
      </div>
    </>
  );
}

export function OgabasseyPdpCriticalCommerceClient({
  cartHref,
  cartProduct,
  initialVariantSelection,
  initialOfferId,
  routeOfferMissing,
  productName,
  variantAxes = [],
  variantAxisOptions = {},
  variantCount,
}: OgabasseyPdpCriticalCommerceClientProps) {
  return (
    <OgabasseyPdpCriticalCommerceProvider
      cartProduct={cartProduct}
      initialVariantSelection={initialVariantSelection}
      initialOfferId={initialOfferId}
      routeOfferMissing={routeOfferMissing}
      variantAxes={variantAxes}
      variantAxisOptions={variantAxisOptions}
      variantCount={variantCount}
    >
      <OgabasseyPdpCriticalCommerceSummary />
      <OgabasseyPdpCriticalCommerceControls
        cartHref={cartHref}
        productName={productName}
      />
    </OgabasseyPdpCriticalCommerceProvider>
  );
}
