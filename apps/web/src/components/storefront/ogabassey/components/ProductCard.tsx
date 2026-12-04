'use client';

import { ArrowRightLeft, Heart, Star } from 'lucide-react';
import Link from 'next/link';
import React, { useState } from 'react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { getProductUrl } from '@/lib/product-url';
import { asRoute } from '@/lib/routes';
import { requiresOgabasseyProductSelection } from '../product-selection';
import { useV2Comparison } from '../providers/v2-comparison-context';
import { useV2Saved } from '../providers/v2-saved-context';
import type { Product } from '../types';
import categoryStyles from './product-card-category.module.css';
import { ProductCardImage } from './product-card-image';
import { ProductCardListView } from './product-card-list-view';
import { ProductCardQuickAdd } from './product-card-quick-add';
import { STOREFRONT_PRODUCT_CARD_IMAGE_SIZES } from './product-grid-image-sizes';

interface ProductCardProps {
  product: Product;
  onAddToCart: (e: React.MouseEvent, product: Product) => void;
  isAdded: boolean;
  appearance?: 'category';
  viewMode?: 'grid' | 'list';
  /** Overrides built-in `content-visibility` reservation (empty string disables deferral on first-screen paginated cards). */
  contentVisibilityClassName?: string;
  /** First-screen category candidates must not wait for lazy-load layout. */
  imagePriority?: boolean;
  imageLoading?: "eager" | "lazy";
}

/** Strips HTML tags iteratively to prevent bypass via nested tags like `<<script>script>`. */
function stripHtml(html: string): string {
  if (!html) return '';
  let result = html;
  let prev = '';
  while (result !== prev) {
    prev = result;
    result = result.replace(/<[^>]*>/g, '');
  }
  return result;
}

/** Only real, finite, positive ratings earn a star row. */
function hasVisibleRating(rating: number | undefined): rating is number {
  return typeof rating === 'number' && Number.isFinite(rating) && rating > 0;
}

const PLATFORM_LABELS: Record<string, string> = {
  'Nintendo Switch': 'Switch',
  'PlayStation 4': 'PS4',
  'PlayStation 5': 'PS5',
};

/** Resolves the platform or condition badge styling and display text for a product card. */
function resolveProductCardBadge(
  product: Product,
): { colorClass: string; label: string } | null {
  const platform = product.variant_attributes?.Platform;
  if (!platform && !product.condition) return null;
  const badgeText = platform
    ? Array.isArray(platform)
      ? 'Multi-Platform'
      : String(platform)
    : String(product.condition || '');
  const lower = badgeText.toLowerCase();
  const colorClass = platform
    ? /playstation|ps5|ps4/.test(lower)
      ? 'ogabassey-product-card-badge--playstation'
      : lower.includes('xbox')
        ? 'ogabassey-product-card-badge--xbox'
        : /nintendo|switch/.test(lower)
          ? 'ogabassey-product-card-badge--nintendo'
          : lower.includes('multi')
            ? 'ogabassey-product-card-badge--multi'
            : 'ogabassey-product-card-badge--condition'
    : product.condition === 'New'
      ? 'ogabassey-product-card-badge--new'
      : 'ogabassey-product-card-badge--condition';
  return { colorClass, label: PLATFORM_LABELS[badgeText] ?? badgeText };
}

/** Renders the OgaBassey storefront product card in grid or list view. */
export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  onAddToCart,
  isAdded,
  viewMode = 'grid',
  appearance,
  contentVisibilityClassName,
  imagePriority = false,
  imageLoading,
}) => {
  const category = appearance === 'category';
  const contentVisibilityClasses =
    contentVisibilityClassName ??
    (viewMode === 'grid'
      ? 'content-auto [contain-intrinsic-size:auto_350px]'
      : 'content-auto [contain-intrinsic-size:auto_200px]');
  const { toggleSaved, isSaved } = useV2Saved();
  const { addToCompare, removeFromCompare, isInCompare } = useV2Comparison();
  const [showPlusOne, setShowPlusOne] = useState(false);
  const merchantContext = useMerchantSafe();
  const basePath = merchantContext?.basePath || '';

  const isLiked = isSaved(product.id);
  const isComparing = isInCompare(product.id);

  const toggleLike = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    toggleSaved(product);
  };

  const toggleCompare = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isComparing) {
      removeFromCompare(product.id);
    } else {
      addToCompare(product);
    }
  };

  const handleCartClick = (e: React.MouseEvent) => {
    onAddToCart(e, product);
    setShowPlusOne(true);
    setTimeout(() => setShowPlusOne(false), 1000);
  };

  const linkTitle =
    `${product.name}${product.brand ? ` - ${product.brand}` : ''} ${product.condition || ''}`.trim();
  const linkAriaLabel = `Buy ${product.name} for ${product.price}`;
  const productForUrl = { ...product, id: String(product.id) };
  const productHref = asRoute(`${basePath}${getProductUrl(productForUrl)}`);
  const requiresSelection = requiresOgabasseyProductSelection(product);
  const badge = resolveProductCardBadge(product);
  const showRating = hasVisibleRating(product.rating);
  const plainDescription = stripHtml(product.description || '');

  if (viewMode !== 'grid') {
    return (
      <ProductCardListView
        appearance={appearance}
        badge={badge}
        contentVisibilityClasses={contentVisibilityClasses}
        descriptionPreview={
          plainDescription.substring(0, 150) || 'No description available.'
        }
        handleCartClick={handleCartClick}
        imagePriority={imagePriority}
        isAdded={isAdded}
        isComparing={isComparing}
        isLiked={isLiked}
        linkAriaLabel={linkAriaLabel}
        linkTitle={linkTitle}
        product={product}
        productHref={productHref}
        requiresSelection={requiresSelection}
        showPlusOne={showPlusOne}
        showRating={showRating}
        toggleCompare={toggleCompare}
        toggleLike={toggleLike}
      />
    );
  }

  return (
    <div
      className={`${category ? categoryStyles.card : 'bg-white border border-gray-100 rounded-2xl shadow-sm md:hover:shadow-xl'} p-3 md:p-4 transition-[box-shadow,transform] duration-300 group flex flex-col h-full relative active:scale-[0.98] md:active:scale-100 touch-manipulation ${contentVisibilityClasses}`}
    >
      <Link
        href={productHref}
        prefetch={false}
        title={linkTitle}
        aria-label={linkAriaLabel}
        className="absolute inset-0 z-0"
      >
        <span className="sr-only">
          {product.name} - {product.price}
        </span>
      </Link>

      {badge && (
        <div
          className={`absolute top-1.5 left-1.5 md:top-2 md:left-2 text-white text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wide ${category ? '' : 'shadow-md'} z-30 ${badge.colorClass}`}
        >
          {badge.label}
        </div>
      )}

      <div
        className={`${category ? categoryStyles.media : 'ogabassey-product-card-image-surface bg-gray-50 rounded-2xl'} relative aspect-square mb-3 md:mb-4 flex items-center justify-center overflow-hidden z-10 pointer-events-none`}
      >
        <ProductCardImage
          product={product}
          sizes={STOREFRONT_PRODUCT_CARD_IMAGE_SIZES}
          imagePriority={imagePriority}
          imageLoading={imageLoading}
          className={
            category
              ? categoryStyles.photo
              : 'object-cover transition-transform duration-500 md:group-hover:scale-105'
          }
        />

        <div className="absolute top-1.5 right-1.5 md:top-2 md:right-2 z-20 flex flex-col gap-1.5 md:gap-2">
          <button
            type="button"
            onClick={toggleLike}
            data-active={category ? isLiked : undefined}
            className={`h-7 w-7 md:h-8 md:w-8 flex items-center justify-center rounded-full shadow-sm border transition-all duration-200 pointer-events-auto active:scale-95 ${
              category
                ? categoryStyles.action
                : isLiked
                  ? 'bg-white border-red-100 text-red-600'
                  : 'bg-white/90 backdrop-blur-xs border-white/50 text-gray-500 md:hover:text-red-600 md:hover:bg-white'
            }`}
            aria-label={isLiked ? 'Remove from wishlist' : 'Add to wishlist'}
            title={isLiked ? 'Remove from Wishlist' : 'Add to Wishlist'}
          >
            <Heart
              size={14}
              fill={isLiked ? 'currentColor' : 'none'}
              strokeWidth={2}
              className="md:w-4 md:h-4"
            />
          </button>

          <button
            type="button"
            onClick={toggleCompare}
            data-active={category ? isComparing : undefined}
            className={`h-7 w-7 md:h-8 md:w-8 flex items-center justify-center rounded-full shadow-sm border transition-all duration-200 pointer-events-auto active:scale-95 ${
              category
                ? categoryStyles.action
                : isComparing
                  ? 'bg-primary/10 border-primary/20 text-primary'
                  : 'bg-white/90 backdrop-blur-xs border-white/50 text-gray-500 md:hover:text-primary md:hover:bg-white'
            }`}
            aria-label={
              isComparing ? 'Remove from comparison' : 'Add to comparison'
            }
            title={isComparing ? 'Remove from Compare' : 'Add to Compare'}
          >
            <ArrowRightLeft
              size={14}
              strokeWidth={2}
              className="md:w-4 md:h-4"
            />
          </button>
        </div>

        <ProductCardQuickAdd
          appearance={appearance}
          handleCartClick={handleCartClick}
          isAdded={isAdded}
          productHref={productHref}
          productName={product.name}
          requiresSelection={requiresSelection}
          showPlusOne={showPlusOne}
        />
      </div>

      <div className="flex flex-col flex-1 pointer-events-none px-1 pt-1">
        {showRating && (
          <div className="flex items-center gap-1 mb-1.5">
            {[...Array(5)].map((_, i) => (
              <Star
                key={i}
                size={12}
                className={`${i < Math.floor(product.rating ?? 0) ? 'fill-amber-400 text-amber-400' : 'text-gray-300'}`}
              />
            ))}
            <span
              className={`text-[10px] ${category ? categoryStyles.muted : 'text-gray-400'} ml-1`}
            >
              ({product.rating})
            </span>
          </div>
        )}

        <h3
          className={`font-bold text-base mb-1 leading-tight line-clamp-2 transition-colors ${category ? categoryStyles.title : 'text-gray-900 md:group-hover:text-primary'}`}
        >
          {product.name}
        </h3>

        <p
          className={`text-xs mb-3 line-clamp-2 leading-relaxed hidden md:block ${category ? categoryStyles.muted : 'text-gray-500'}`}
        >
          {plainDescription.substring(0, 100) || 'No description available.'}
        </p>

        <div className="mt-auto pt-2">
          <span
            className={`font-extrabold text-lg tracking-tight ${category ? categoryStyles.price : 'text-primary'}`}
          >
            {product.price}
          </span>
        </div>
      </div>
    </div>
  );
};
