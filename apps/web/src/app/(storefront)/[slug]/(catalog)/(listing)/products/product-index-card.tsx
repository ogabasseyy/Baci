import {
  formatCanonicalProductConditionLabel,
  normalizeCanonicalProductCondition,
} from '@baci/shared/lib';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import {
  STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION,
  STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH,
} from '@/components/storefront/ogabassey/components/product-grid-image-sizes';
import type { NormalizedProduct } from '@/lib/normalize-product';
import { asRoute } from '@/lib/routes';
import { getProductUrl } from '@/lib/seo-utils';

/**
 * Calibrated for 2-col (<768px), 3-col (768–1023px), and 4-col (1024px+)
 * index and discovery grids (`grid-cols-2 md:grid-cols-3 lg:grid-cols-4`).
 * Retains `calc(50vw - 24px)` on mobile to avoid 3x-DPR softness while
 * narrowing tablet and `lg` viewports. Grids with wider breakpoints (such as
 * `SearchResultsGrid`'s `grid-cols-2 xl:grid-cols-3`) override via `imageSizes`.
 */
export const PRODUCT_INDEX_CARD_IMAGE_SIZES =
  '(max-width: 767px) calc(50vw - 24px), (max-width: 1023px) 33vw, (max-width: 1279px) 25vw, 280px';

interface ProductIndexCardProps {
  formattedPrice: string;
  pathPrefix: string;
  product: NormalizedProduct;
  modern?: boolean;
  footer?: ReactNode;
  /** Opt in only for a measured first-screen LCP candidate (`eager` + `fetchPriority="high"`). */
  imagePriority?: boolean;
  /** Override image loading strategy without elevating `fetchPriority` (e.g. above-the-fold non-LCP cards). */
  imageLoading?: 'eager' | 'lazy';
  /** Override fetchPriority independently of preload (e.g. Row-1 grid siblings). */
  imageFetchPriority?: 'high' | 'low' | 'auto';
  /** Override responsive `sizes` when the enclosing grid uses non-default column breakpoints. */
  imageSizes?: string;
  headingLevel?: 'h2' | 'h3';
  posInSet?: number;
  setSize?: number;
}

function hasRenderableImage(image?: string | null) {
  return typeof image === 'string' && image.trim() !== '';
}

function getConditionBadgeLabel(product: NormalizedProduct) {
  // Search cards price the matched option, so the badge names the matched
  // condition — not the parent's full set, which would advertise a used
  // price beneath "New & Used".
  const matchedCondition = product.searchMatch?.condition
    ? normalizeCanonicalProductCondition(product.searchMatch.condition)
    : '';
  if (matchedCondition) {
    return matchedCondition === 'new'
      ? null
      : (formatCanonicalProductConditionLabel(matchedCondition) ?? null);
  }
  if (Array.isArray(product.available_conditions)) {
    const normalizedConditions = Array.from(
      new Set(
        product.available_conditions
          .filter(
            (condition): condition is string => typeof condition === 'string'
          )
          .map((condition) => normalizeCanonicalProductCondition(condition))
          .filter(Boolean)
      )
    );

    if (
      normalizedConditions.length === 2 &&
      normalizedConditions.includes('new') &&
      normalizedConditions.includes('used')
    ) {
      return 'New & Used';
    }

    if (normalizedConditions.length === 1) {
      return normalizedConditions[0] === 'new'
        ? null
        : (formatCanonicalProductConditionLabel(normalizedConditions[0]) ??
            null);
    }

    if (normalizedConditions.length > 1) {
      return 'Multiple Conditions';
    }
  }

  if (product.has_condition_offers) {
    return 'New & Used';
  }

  const normalizedProductCondition =
    typeof product.condition === 'string'
      ? normalizeCanonicalProductCondition(product.condition)
      : '';

  return normalizedProductCondition && normalizedProductCondition !== 'new'
    ? (formatCanonicalProductConditionLabel(normalizedProductCondition) ?? null)
    : null;
}

export function ProductIndexCard({
  formattedPrice,
  pathPrefix,
  product,
  modern = false,
  footer,
  imagePriority = false,
  imageLoading,
  imageFetchPriority,
  imageSizes = PRODUCT_INDEX_CARD_IMAGE_SIZES,
  headingLevel = 'h3',
  posInSet,
  setSize,
}: ProductIndexCardProps) {
  const HeadingTag = headingLevel;
  const productPath = `${pathPrefix}${getProductUrl({
    id: product.id,
    name: product.name,
    slug: product.slug,
    category: product.category,
    category_slug: product.category_slug,
    canonical_url: product.canonical_url,
  })}`;
  const matchParams = new URLSearchParams();
  if (product.searchMatch?.variantId)
    matchParams.set('variant_id', product.searchMatch.variantId);
  // An exact option id resolves its own live condition on the PDP. A
  // snapshot condition can go stale after this page renders (the merchant
  // reconditions the option), and pairing it with the id would make the
  // resolver reject the identified option.
  if (
    product.searchMatch?.condition &&
    !product.searchMatch.variantId &&
    !product.searchMatch.offerId
  )
    matchParams.set('condition', product.searchMatch.condition);
  if (product.searchMatch?.offerId)
    matchParams.set('offer_id', product.searchMatch.offerId);
  // ID-less matches carry an explicit base identity so the PDP keeps the
  // advertised base price instead of resolving a same-condition offer.
  if (
    product.searchMatch &&
    !product.searchMatch.variantId &&
    !product.searchMatch.offerId
  )
    matchParams.set('match_base', '1');
  const searchProductPath = matchParams.size
    ? `${productPath}?${matchParams}`
    : productPath;
  const conditionBadgeLabel = getConditionBadgeLabel(product);
  const actionLabel =
    product.variant_model === 'sku_matrix' ||
    product.has_condition_offers ||
    product.searchMatch?.variantId
      ? 'Options'
      : 'Buy';
  const actionAriaLabel =
    actionLabel === 'Options'
      ? `Options for ${product.name}`
      : `Buy ${product.name}`;

  return (
    <article
      aria-posinset={posInSet}
      aria-setsize={setSize}
      className={
        modern
          ? 'oga-index-card flex h-full flex-col overflow-hidden rounded-2xl border border-store-background-text/10 bg-store-background'
          : 'oga-index-card overflow-hidden rounded-3xl border border-store-background-text/10 bg-store-background shadow-sm transition-shadow hover:shadow-lg'
      }
    >
      <Link
        href={asRoute(searchProductPath)}
        prefetch={false}
        rel={matchParams.size > 0 ? 'nofollow' : undefined}
        className={modern ? 'block flex-1' : 'block h-full'}
      >
        <div className="oga-index-card-image relative aspect-square bg-store-background-text/5">
          {hasRenderableImage(product.image) ? (
            <CdnFormatImage
              alt={product.name}
              className={
                modern
                  ? 'h-full w-full object-contain p-3'
                  : 'h-full w-full object-cover'
              }
              width={STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION}
              height={STOREFRONT_PRODUCT_CARD_IMAGE_DIMENSION}
              loading={imagePriority ? 'eager' : (imageLoading ?? 'lazy')}
              fetchPriority={
                imageFetchPriority ?? (imagePriority ? 'high' : 'auto')
              }
              preload={imagePriority}
              sizes={imageSizes}
              maxSrcSetWidth={STOREFRONT_PRODUCT_CARD_MAX_SRCSET_WIDTH}
              src={product.image}
            />
          ) : (
            <div
              role="img"
              aria-label={`No image available for ${product.name}`}
              className="flex h-full items-center justify-center px-4 text-center text-sm font-medium text-store-background-text/75"
            >
              Image coming soon
            </div>
          )}
          {conditionBadgeLabel && (
            <span
              className={
                modern
                  ? 'oga-index-condition absolute top-2 left-2 rounded-md bg-store-background px-2 py-1 text-[11px] text-store-background-text'
                  : 'oga-index-condition absolute top-2 right-2 rounded-full bg-store-primary px-2 py-0.5 text-xs font-bold uppercase text-white'
              }
            >
              {conditionBadgeLabel}
            </span>
          )}
        </div>

        <div
          className={
            modern
              ? 'oga-index-card-copy space-y-2 p-3'
              : 'oga-index-card-copy space-y-3 p-4'
          }
        >
          <div className="space-y-1">
            {!modern && product.category && (
              <p className="text-xs font-medium uppercase tracking-[0.12em] text-store-background-text/80">
                {product.category}
              </p>
            )}
            <HeadingTag
              className={
                modern
                  ? 'min-h-10 line-clamp-2 text-sm font-medium text-store-background-text'
                  : 'line-clamp-2 text-base font-semibold text-store-background-text'
              }
            >
              {product.name}
            </HeadingTag>
          </div>

          <div className="flex items-center justify-between gap-3">
            <p
              className={
                modern
                  ? 'oga-index-price text-base font-bold text-store-background-text'
                  : 'oga-index-price text-sm font-semibold text-store-background-text'
              }
            >
              {formattedPrice}
            </p>
            {!modern && (
              <span className="text-xs font-medium text-store-background-text/75">
                View
              </span>
            )}
          </div>
        </div>
      </Link>
      {modern && (
        <div className="oga-index-card-actions mx-3 flex items-center justify-between gap-2 border-t border-store-background-text/10 py-1.5">
          <div className="min-w-0 flex-1">{footer}</div>
          <Link
            prefetch={false}
            href={asRoute(searchProductPath)}
            rel={matchParams.size > 0 ? 'nofollow' : undefined}
            aria-label={actionAriaLabel}
            className="oga-index-buy flex min-h-11 min-w-11 items-center justify-center rounded-lg bg-store-background-text/5 px-2 text-xs font-medium text-store-background-text"
          >
            {actionLabel}
          </Link>
        </div>
      )}
    </article>
  );
}
