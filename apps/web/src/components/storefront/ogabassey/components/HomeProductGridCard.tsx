'use client';

import {
  formatProductConditionDisplayLabel,
  type ProductConditionLabelPreset,
} from '@baci/shared/lib/product-condition';
import { getProductImageAlt } from '@baci/shared/lib/product-image-alt';
import Link from 'next/link';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import { useViewportActivation } from '@/components/storefront/use-viewport-activation';
import { PLACEHOLDER_IMAGE } from '@/lib/image-utils';
import { getProductUrl } from '@/lib/product-url';
import { asRoute } from '@/lib/routes';
import type { Product } from '../types';
import { getProductConditionClass } from './product-condition-class';
import {
  HOME_PRODUCT_GRID_CARD_IMAGE_HEIGHT,
  HOME_PRODUCT_GRID_CARD_IMAGE_SIZES,
  HOME_PRODUCT_GRID_CARD_IMAGE_WIDTH,
  HOME_PRODUCT_GRID_CARD_MAX_SRCSET_WIDTH,
  HOME_PRODUCT_GRID_CARD_MIN_SRCSET_WIDTH,
} from './product-grid-image-sizes';
import { resolveProductImageSource } from './product-image-source';
import { ProductRatingRow } from './ProductRatingRow';

interface HomeProductGridCardProps {
  product: Product;
  basePath?: string;
  ctaLabel?: string;
  conditionPreset?: ProductConditionLabelPreset;
  deferImageLoading?: boolean;
  /**
   * Render the fallback's JPEG tier instead of the AVIF tier: set for
   * cards the static fallback already rendered, so the swap reuses the
   * fetched bytes instead of downloading the AVIF tier.
   */
  disableAvifTier?: boolean;
}

export function HomeProductGridCard({
  product,
  basePath = '',
  ctaLabel = 'Check Price',
  conditionPreset = 'nigerian_electronics',
  deferImageLoading = false,
  disableAvifTier = false,
}: HomeProductGridCardProps) {
  const { ref: imageViewportRef, isActive: isImageViewportActive } =
    useViewportActivation<HTMLDivElement>({
      enabled: deferImageLoading,
      rootMargin: '150px 0px',
      timeoutMs: 6000,
    });
  const shouldRenderImage = !deferImageLoading || isImageViewportActive;
  const productHref = asRoute(
    `${basePath}${getProductUrl({ ...product, id: String(product.id) })}`
  );
  const linkTitle =
    `${product.name}${product.brand ? ` - ${product.brand}` : ''}`.trim();
  const productImage = resolveProductImageSource(
    [product.image, product.images?.[0]],
    PLACEHOLDER_IMAGE
  );
  const productImageAlt = productImage.isPlaceholder
    ? ''
    : getProductImageAlt(product, {
        renderedImageUrl: productImage.src,
      });

  const conditionLabel = product.condition
    ? (formatProductConditionDisplayLabel(product.condition, conditionPreset) ??
      product.condition)
    : undefined;

  // Keep geometry-affecting classes in sync with storefront-home-critical.css;
  // the homepage critical CSS provides a semantic card shell to prevent mobile CLS.
  return (
    <div className="ogabassey-home-product-card">
      <Link
        href={productHref}
        prefetch={false}
        title={linkTitle}
        className="absolute inset-0 z-0"
      >
        <span className="sr-only">
          View {product.name} for {product.price}
        </span>
      </Link>

      <div
        ref={imageViewportRef}
        className="ogabassey-home-product-card__media"
      >
        {product.condition && conditionLabel && (
          <div
            className={`ogabassey-home-product-card__condition ${getProductConditionClass(product.condition)}`}
          >
            {conditionLabel}
          </div>
        )}

        {shouldRenderImage ? (
          <CdnFormatImage
            src={productImage.src}
            alt={productImageAlt}
            width={HOME_PRODUCT_GRID_CARD_IMAGE_WIDTH}
            height={HOME_PRODUCT_GRID_CARD_IMAGE_HEIGHT}
            minSrcSetWidth={HOME_PRODUCT_GRID_CARD_MIN_SRCSET_WIDTH}
            maxSrcSetWidth={HOME_PRODUCT_GRID_CARD_MAX_SRCSET_WIDTH}
            sizes={HOME_PRODUCT_GRID_CARD_IMAGE_SIZES}
            loading="lazy"
            fetchPriority="low"
            disableAvifTier={disableAvifTier}
            className="ogabassey-home-product-card__image"
          />
        ) : (
          <div className="ogabassey-home-product-card__placeholder" />
        )}
      </div>

      <div className="ogabassey-home-product-card__body">
        <h3 className="ogabassey-home-product-card__title">
          {product.name}
          {product.spec && (
            <span className="ogabassey-home-product-card__spec">
              {product.spec}
            </span>
          )}
        </h3>

        <ProductRatingRow rating={product.rating} />

        <div className="ogabassey-home-product-card__footer">
          <span className="ogabassey-home-product-card__price">
            {product.price}
          </span>
          <span className="ogabassey-home-product-card__details">
            {ctaLabel}
          </span>
        </div>
      </div>
    </div>
  );
}
