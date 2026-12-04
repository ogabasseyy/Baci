'use client';

import type { Route } from 'next';
import { useState } from 'react';
import { resolveVariantSelection } from '@baci/shared/lib';
import { getVariantConnectivityDisclosure } from '@/lib/storefront-variant-disclosure';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import {
  OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH,
  OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY,
  OGABASSEY_PDP_PRIMARY_IMAGE_SIZES,
} from '@/components/storefront/ogabassey/config/product-media';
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
  useOptionalOgabasseyPdpCriticalCommerce,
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

export function OgabasseyPdpCriticalProductImage({
  alt,
  fallbackImage,
}: {
  alt: string;
  fallbackImage: string;
}) {
  const commerceState = useOptionalOgabasseyPdpCriticalCommerce();
  // Track images that fail to load (e.g. a variant photo that 404s on the CDN)
  // so the above-the-fold LCP image never stays broken — it falls back to the
  // product's base image, matching the gallery's fallback behavior.
  const [brokenImages, setBrokenImages] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const preferredImage = commerceState?.productForCart.image || fallbackImage;
  const image =
    preferredImage && !brokenImages.has(preferredImage)
      ? preferredImage
      : fallbackImage && !brokenImages.has(fallbackImage)
        ? fallbackImage
        : null;

  if (!image) {
    return null;
  }

  return (
    // Explicit per-format `<picture>` (AVIF `<source>` + jpeg/png `<img>`
    // fallback) so the LCP hero paints the same AVIF bytes the PDP resource
    // hint preloads — Cloudflare Free ignores `Vary: Accept`, so a single
    // `format=auto` URL could serve non-AVIF browsers undecodable bytes.
    <CdnFormatImage
      alt={alt}
      data-ogabassey-pdp-image="true"
      decoding="sync"
      fetchPriority="high"
      fill
      key={image}
      loading="eager"
      onError={() =>
        setBrokenImages((previous) =>
          !image || previous.has(image)
            ? previous
            : new Set(previous).add(image)
        )
      }
      minSrcSetWidth={OGABASSEY_PDP_PRIMARY_IMAGE_MIN_SRCSET_WIDTH}
      quality={OGABASSEY_PDP_PRIMARY_IMAGE_QUALITY}
      sizes={OGABASSEY_PDP_PRIMARY_IMAGE_SIZES}
      src={image}
    />
  );
}

export function OgabasseyPdpCriticalCommerceSummary() {
  const {
    currency,
    handleAttributeSelection,
    productForCart,
    renderableVariantAxes,
    routeOfferMissingActive,
    selectedAttributes,
    variantAxisOptions,
    variants,
  } = useOgabasseyPdpCriticalCommerce();
  const selectedVariant =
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
          {formatCriticalPrice(productForCart.price, currency)}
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
