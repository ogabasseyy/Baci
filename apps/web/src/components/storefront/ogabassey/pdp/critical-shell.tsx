import type { ProductConditionLabelPreset } from '@baci/shared/lib/product-condition';
import type { Route } from 'next';
import Link from 'next/link';
import { type ReactNode, Suspense } from 'react';
import { StorefrontRouteAppearance } from '@/app/(storefront)/storefront-route-appearance';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import {
  COMPACT_OPTIONS,
  type CurrencyConfig,
  formatCurrencyWithConfig,
} from '@/lib/currency';
import { OgabasseyPdpCriticalConditionBadge } from './critical-commerce-condition.client';
import { DEFAULT_CRITICAL_PRICE_CURRENCY } from './critical-commerce-selection';
import { OgabasseyPdpCriticalProductImage } from './critical-product-image';
import type { OgabasseyPdpCriticalProduct } from './critical-product';

interface OgabasseyPdpCriticalShellProps {
  basePath?: string;
  basePathPromise?: Promise<string>;
  children?: ReactNode;
  conditionPreset?: ProductConditionLabelPreset;
  currency?: CurrencyConfig;
  fallbackImage?: string | null;
  initialImage?: string | null;
  product: OgabasseyPdpCriticalProduct;
  summaryCommerce?: ReactNode;
}

// December price-title follow-up. Scope by product ID so other merchants
// and the separate title experiment retain the original layout.
const COMPACT_OFFER_IDS = new Set([
  'c637e402-1589-43f8-81b3-cd4647d53abd', // google-pixel-11-pro
  'e168c606-d502-4f51-b997-a1f7638a820c', // infinix-hot-70
  'ef54a3c2-23ff-4c97-b6ca-30eeb85ccbae', // iphone-14-pro
  'b68350f2-21d5-4914-b7e5-5c32aa203684', // iphone-16e
  'f990c173-1279-4429-b4bb-9e5dc8b29150', // iphone-8
  '755ea28a-5901-4cb4-8cde-76f2c393ba45', // iphone-xs-max
  '732ccca2-1ea1-4e0a-ab0e-d647f48c9450', // playstation-5-pro-2tb
  '9f6199d9-db47-4c54-bffd-76a61007e125', // redmi-note-17-pro-max-5g
  '967242c8-41aa-4657-8fbe-5d3c0bb6a88b', // samsung-galaxy-s10
  '5354c231-ae56-426b-8414-01ebf2c14e70', // samsung-galaxy-s10-plus
  '79f461fa-0439-4122-9f04-3a30e3bce96e', // samsung-galaxy-s23-ultra
  '9c4950b3-13a4-4112-8abc-1ecb1953cd3d', // samsung-galaxy-z-fold-3
  'ff108e65-c3b2-438e-9b0c-56957272359f', // tecno-camon-50
  'c73e109c-bb26-407b-a9a3-096f3909423a', // tecno-camon-slim
]);

const RATING_FORMATTER: Intl.NumberFormat = new Intl.NumberFormat('en-NG', {
  maximumFractionDigits: 1,
});

function formatPrice(price: number, currency: CurrencyConfig) {
  return formatCurrencyWithConfig(price, currency, COMPACT_OPTIONS);
}

function formatRating(rating: number) {
  const boundedRating = Math.min(Math.max(rating, 0), 5);

  return RATING_FORMATTER.format(boundedRating);
}

function buildPath(basePath: string, path: string): Route {
  const prefix = basePath === '/' ? '' : basePath.replace(/\/$/, '');
  return (`${prefix}${path}` || '/') as Route;
}

function OgabasseyPdpCriticalBreadcrumbItems({
  basePath,
  product,
}: Pick<OgabasseyPdpCriticalShellProps, 'product'> & {
  basePath: string;
}) {
  return (
    <>
      <Link href={buildPath(basePath, '/')} prefetch={false}>
        Home
      </Link>
      <span aria-hidden="true">/</span>
      <Link
        href={buildPath(basePath, `/${product.categorySlug}`)}
        prefetch={false}
      >
        {product.categoryName}
      </Link>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{product.name}</span>
    </>
  );
}

function OgabasseyPdpCriticalBreadcrumbFallback({
  product,
}: Pick<OgabasseyPdpCriticalShellProps, 'product'>) {
  return (
    <>
      <span>Home</span>
      <span aria-hidden="true">/</span>
      <span>{product.categoryName}</span>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{product.name}</span>
    </>
  );
}

async function OgabasseyPdpResolvedCriticalBreadcrumbs({
  basePathPromise,
  product,
}: Pick<OgabasseyPdpCriticalShellProps, 'product'> & {
  basePathPromise: Promise<string>;
}) {
  const basePath = await basePathPromise;

  return (
    <OgabasseyPdpCriticalBreadcrumbItems
      basePath={basePath}
      product={product}
    />
  );
}

export function OgabasseyPdpCriticalShell({
  basePath = '',
  basePathPromise,
  children,
  conditionPreset,
  currency = DEFAULT_CRITICAL_PRICE_CURRENCY,
  fallbackImage,
  initialImage,
  product,
  summaryCommerce,
}: OgabasseyPdpCriticalShellProps) {
  const compactOffer = COMPACT_OFFER_IDS.has(product.id);
  const intro = product.descriptionExcerpt ? (
    <p data-ogabassey-pdp-intro>{product.descriptionExcerpt}</p>
  ) : null;
  const aggregateRatingCount = Math.max(
    product.reviewCount,
    product.ratingCount
  );
  // A positive rating value is itself a signal (schema ratingValue can
  // arrive without counts); only a product with neither renders no row.
  const hasRatingSignal = product.rating > 0;
  const hasRatingRow = aggregateRatingCount > 0 || hasRatingSignal;
  const ratingText = formatRating(product.rating);
  const reviewCountText =
    product.reviewCount > 0
      ? `${product.reviewCount} ${
          product.reviewCount === 1 ? 'Review' : 'Reviews'
        }`
      : `${aggregateRatingCount} ${
          aggregateRatingCount === 1 ? 'Rating' : 'Ratings'
        }`;
  return (
    <StorefrontRouteAppearance identifier={OGABASSEY_TEMPLATE_ID}>
      <section data-ogabassey-pdp-critical-shell>
      <div data-ogabassey-pdp-critical-inner>
        <nav data-ogabassey-pdp-breadcrumbs aria-label="Breadcrumb">
          {basePathPromise ? (
            <Suspense
              fallback={
                <OgabasseyPdpCriticalBreadcrumbFallback product={product} />
              }
            >
              <OgabasseyPdpResolvedCriticalBreadcrumbs
                basePathPromise={basePathPromise}
                product={product}
              />
            </Suspense>
          ) : (
            <OgabasseyPdpCriticalBreadcrumbItems
              basePath={basePath}
              product={product}
            />
          )}
        </nav>
        <div
          data-ogabassey-pdp-grid
          data-ogabassey-pdp-compact={compactOffer || undefined}
        >
          <div data-ogabassey-pdp-image-frame>
            {product.brand ? (
              <span data-ogabassey-pdp-image-eyebrow>{product.brand}</span>
            ) : null}
            <OgabasseyPdpCriticalProductImage
              alt={product.name}
              fallbackImage={fallbackImage || product.image}
              initialImage={initialImage || product.image}
            />
            <OgabasseyPdpCriticalConditionBadge
              conditionPreset={conditionPreset}
              fallbackCondition={product.condition}
            />
            <div data-ogabassey-pdp-gallery-note>
              <span>Made for your next chapter.</span>
              <span>Keep good tech going.</span>
            </div>
          </div>
          <div data-ogabassey-pdp-summary>
            <p data-ogabassey-pdp-editorial-eyebrow>
              Learn. Create. Earn. Your way.
            </p>
            <p data-ogabassey-pdp-brand>{product.brand}</p>
            <h1 data-ogabassey-pdp-title>{product.name}</h1>
            {!compactOffer && intro}
            {hasRatingRow ? (
              <div data-ogabassey-pdp-rating-row>
                {hasRatingSignal ? (
                  <span
                    data-ogabassey-pdp-stars
                    aria-label={`${ratingText} out of 5 stars`}
                    role="img"
                  >
                    {ratingText} ★
                  </span>
                ) : null}
                {aggregateRatingCount > 0 ? (
                  <span data-ogabassey-pdp-review-count>{reviewCountText}</span>
                ) : null}
              </div>
            ) : null}
            {summaryCommerce || (
              <div data-ogabassey-pdp-price>
                <span data-ogabassey-pdp-price-static>
                  {formatPrice(product.price, currency)}
                </span>
              </div>
            )}
          </div>
          <div data-ogabassey-pdp-commerce-slot>
            {children}
            {compactOffer && intro}
          </div>
        </div>
      </div>
      </section>
    </StorefrontRouteAppearance>
  );
}
