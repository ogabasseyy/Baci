import { getProductImageAlt } from '@baci/shared/lib/product-image-alt';
import { trimString } from '@baci/shared/lib/string-values';
import type React from 'react';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import { PLACEHOLDER_IMAGE } from '@/lib/image-utils';
import type { Product } from '../types';
import {
  STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
  STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
} from './product-grid-image-sizes';

export interface ProductCardImageProps {
  className: string;
  height?: number;
  imagePriority?: boolean;
  imageLoading?: "eager" | "lazy";
  maxSrcSetWidth?: number;
  preloadImage?: boolean;
  product: Product;
  sizes: string;
  width?: number;
}

/**
 * Renders the storefront product card image with CDN format negotiation,
 * explicit intrinsic dimensions, bounded responsive srcSet candidates, and
 * configurable first-row image priority (`eager` + `fetchPriority="high"`).
 */
export const ProductCardImage: React.FC<ProductCardImageProps> = ({
  className,
  height = STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
  imagePriority = false,
  imageLoading = "lazy",
  maxSrcSetWidth = STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
  preloadImage = false,
  product,
  sizes,
  width = STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
}) => {
  const productImageUrl = trimString(product.image);
  const productImageSrc = productImageUrl || PLACEHOLDER_IMAGE;
  const productImageAlt = productImageUrl
    ? getProductImageAlt(product, {
        renderedImageUrl: productImageUrl,
      })
    : '';
  const classTokens = className.trim().split(/\s+/).filter(Boolean);
  const missingDimensionClasses = [
    ...(classTokens.includes('h-full') ? [] : ['h-full']),
    ...(classTokens.includes('w-full') ? [] : ['w-full']),
  ];
  const imageClassName = [...missingDimensionClasses, ...classTokens].join(' ');

  return (
    <CdnFormatImage
      src={productImageSrc}
      alt={productImageAlt}
      width={width}
      height={height}
      sizes={sizes}
      maxSrcSetWidth={maxSrcSetWidth}
      loading={imagePriority ? 'eager' : imageLoading}
      fetchPriority={imagePriority ? 'high' : 'auto'}
      preload={preloadImage}
      className={imageClassName}
    />
  );
};
