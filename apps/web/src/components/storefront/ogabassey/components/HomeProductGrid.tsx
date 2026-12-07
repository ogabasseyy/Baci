'use client';

import type { ProductConditionLabelPreset } from '@baci/shared/lib/product-condition';
import dynamic from 'next/dynamic';
import type { Route } from 'next';
import Link from 'next/link';
import type React from 'react';
import { Fragment, startTransition, useEffect, useRef, useState } from 'react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import type { CurrencyConfig } from '@/lib/currency';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { resolveStorefrontConditionLabelPreset } from '@/lib/storefront-brand-settings';
import { useDeferredActivation } from './deferred-shell-feature';
import type { ProductGridInteractionBindingsValue } from './ProductGridInteractionBindings';
import { DeferredAdUnit } from './deferred-ad-unit';
import type { HomeGridProductSort } from './build-home-grid-products-endpoint';
import type { fetchHomeGridProducts } from './fetch-home-grid-products';
import { FALLBACK_RENDERED_IMAGE_COUNT } from './home-product-grid-constants';
import {
  loadDefaultInteractionBindingsModule,
  loadDefaultInteractiveCardModule,
  type PreviewCatalogModule,
  type ProductGridInteractionBindingsModule,
  type ProductGridItemModule,
} from './home-product-grid-interaction-loaders';
import { STATIC_BINDINGS } from './home-product-grid-static-bindings';
import { useHomeProductGridPagination } from './use-home-product-grid-pagination';
import { HomeProductGridCard } from './HomeProductGridCard';
import { useHomePreviewCatalog } from './useHomePreviewCatalog';
import { useActivationFocusRestore } from './use-activation-focus-restore';
import type { Product } from '../types';
import { joinRouteBasePath, normalizeRouteBasePath } from '@/lib/routes';

const DeferredFloatingParticles = dynamic(
  () => import('./FloatingParticles').then((mod) => mod.FloatingParticles),
  { loading: () => null }
);

export const DEFAULT_HOME_GRID_EMPTY_MESSAGE =
  'Fresh stock is on the way. Browse all products or check back shortly.';

interface HomeProductGridProps {
  basePath?: string;
  merchantId?: string;
  storeSlug?: string;
  currency?: CurrencyConfig;
  conditionPreset?: ProductConditionLabelPreset;
  ctaLabel?: string;
  emptyMessage?: string;
  products?: Product[];
  totalProductCount?: number;
  remainingProductIds?: readonly string[];
  homeSort?: HomeGridProductSort;
  title?: string;
  showViewAll?: boolean;
  initialDisplayCount?: number;
  /** Replays a load-more tap captured before this grid mounted (one-shot). */
  replayLoadMore?: boolean;
  /** Keeps the fallback JPEG tier for initial cards so swaps reuse cached bytes. */
  matchFallbackImageTier?: boolean;
  inlineAdBreakpoints?: number[];
  fetchMoreProducts?: typeof fetchHomeGridProducts;
  loadInteractionBindings?: () => Promise<ProductGridInteractionBindingsModule>;
  loadInteractiveCard?: () => Promise<ProductGridItemModule>;
  loadPreviewCatalog?: () => Promise<PreviewCatalogModule>;
}

/**
 * Renders the homepage featured-products grid with static cards initially and
 * upgrades them to interactive cards inside a transition upon grid interaction.
 */
export function HomeProductGrid({
  basePath: explicitBasePath,
  merchantId,
  storeSlug,
  currency,
  conditionPreset,
  ctaLabel,
  emptyMessage,
  products,
  totalProductCount,
  remainingProductIds,
  homeSort,
  title = 'Featured Products',
  showViewAll = true,
  initialDisplayCount = 8,
  replayLoadMore = false,
  matchFallbackImageTier = false,
  inlineAdBreakpoints = [8, 16],
  fetchMoreProducts,
  loadInteractionBindings,
  loadInteractiveCard,
  loadPreviewCatalog,
}: HomeProductGridProps) {
  const merchantContext = useMerchantSafe();
  const resolvedMerchantId = merchantId ?? merchantContext?.merchant?.id;
  const resolvedCurrency =
    currency ??
    (merchantContext?.merchant
      ? resolveMerchantCurrencyConfig(merchantContext.merchant)
      : undefined);
  const resolvedConditionPreset =
    conditionPreset ??
    (merchantContext?.merchant
      ? resolveStorefrontConditionLabelPreset(merchantContext.merchant)
      : undefined);
  const [InteractionBindings, setInteractionBindings] = useState<
    ProductGridInteractionBindingsModule['ProductGridInteractionBindings'] | null
  >(null);
  const [InteractiveCard, setInteractiveCard] = useState<
    ProductGridItemModule['ProductGridItem'] | null
  >(null);
  const previewCatalog = useHomePreviewCatalog({ products, loadPreviewCatalog });
  const {
    effectiveTotalCount,
    featuredProducts,
    handleLoadMore,
    hasMoreProducts,
    isFallbackTierIndex,
    isLoadingMore,
    loadError,
    visibleProducts,
  } = useHomeProductGridPagination({
    products,
    previewCatalog,
    totalProductCount,
    remainingProductIds,
    homeSort,
    merchantId: resolvedMerchantId,
    storeSlug: storeSlug ?? merchantContext?.merchant?.slug,
    currency: resolvedCurrency,
    initialDisplayCount,
    replayLoadMore,
    matchFallbackImageTier,
    fetchMoreProducts,
  });
  const gridRef = useRef<HTMLElement | null>(null);
  // Grid-scoped focusin activation can swap the subtree out from under a
  // keyboard user's focused element — capture before the swap, restore after.
  const { capture: captureFocusBeforeSwap } = useActivationFocusRestore(
    gridRef,
    Boolean(InteractionBindings && InteractiveCard)
  );
  // Scope activation to fine-pointer/keyboard activity inside the grid itself
  // so touch scrolling or tapping a card on mobile web keeps the clean card
  // without swapping in desktop overlay buttons mid-tap.
  const interactionsActivated = useDeferredActivation({
    timeoutMs: 0,
    activateOnIdle: false,
    deferInteractionActivationUntilNextPaint: true,
    ignoreTouchInteraction: true,
    interactionTargetRef: gridRef,
  });
  useEffect(() => {
    if (!interactionsActivated || (InteractionBindings && InteractiveCard)) {
      return;
    }

    let cancelled = false;
    const resolveBindingsModule = InteractionBindings
      ? Promise.resolve({ ProductGridInteractionBindings: InteractionBindings })
      : (loadInteractionBindings ?? loadDefaultInteractionBindingsModule)();
    const resolveInteractiveCardModule = InteractiveCard
      ? Promise.resolve({ ProductGridItem: InteractiveCard })
      : (loadInteractiveCard ?? loadDefaultInteractiveCardModule)();

    void Promise.all([resolveBindingsModule, resolveInteractiveCardModule]).then(
      ([bindingsModule, interactiveCardModule]) => {
        if (cancelled) return;
        captureFocusBeforeSwap();
        startTransition(() => {
          setInteractionBindings(() => bindingsModule.ProductGridInteractionBindings);
          setInteractiveCard(() => interactiveCardModule.ProductGridItem);
        });
      }
    );

    return () => {
      cancelled = true;
    };
  }, [
    InteractiveCard,
    InteractionBindings,
    interactionsActivated,
    loadInteractionBindings,
    loadInteractiveCard,
  ]);

  const rawBasePath = explicitBasePath ?? (storeSlug ? `/${storeSlug}` : '');
  const basePath = normalizeRouteBasePath(rawBasePath);
  const allProductsHref = joinRouteBasePath(basePath, '/products');

  const renderGrid = (
    bindings: ProductGridInteractionBindingsValue,
    deferInteractiveChrome: boolean
  ) => (
    <section ref={gridRef} className="ogabassey-home-products">
      <div className="ogabassey-home-products__header">
        <div>
          {title === 'Featured Products' && (
            <span className="ogabassey-home-products__eyebrow">Best Sellers</span>
          )}
          <h2 className="ogabassey-home-products__title">{title}</h2>
        </div>
        {showViewAll && (
          <Link
            href={allProductsHref as Route}
            prefetch={false}
            className="ogabassey-home-products__view-all"
          >
            View all products
          </Link>
        )}
      </div>

      {featuredProducts.length === 0 ? (
        <div className="ogabassey-home-products__empty">
          <p className="ogabassey-home-products__empty-text">
            {emptyMessage?.trim() || DEFAULT_HOME_GRID_EMPTY_MESSAGE}
          </p>
        </div>
      ) : (
        <div className="ogabassey-home-products__grid">
          {visibleProducts.map((product, index) => (
            <Fragment key={product.id}>
              {deferInteractiveChrome || !InteractiveCard ? (
                <HomeProductGridCard
                  basePath={basePath}
                  conditionPreset={resolvedConditionPreset}
                  ctaLabel={ctaLabel}
                  product={product}
                  deferImageLoading={index >= FALLBACK_RENDERED_IMAGE_COUNT}
                  disableAvifTier={isFallbackTierIndex(index)}
                />
              ) : (
                <InteractiveCard
                  basePath={basePath}
                  conditionPreset={resolvedConditionPreset}
                  ctaLabel={ctaLabel}
                  product={product}
                  onAddToCart={(event, selectedProduct) =>
                    bindings.onAddToCart(event, selectedProduct)
                  }
                  isAdded={bindings.isAdded(product.id)}
                  cartQuantity={bindings.getCartQuantity(product.id)}
                  viewMode="grid"
                  isWishlisted={bindings.isWishlisted(product.id)}
                  onToggleWishlist={(event) =>
                    bindings.onToggleWishlist(event, product)
                  }
                  deferInteractiveChrome={deferInteractiveChrome}
                  interactiveChromeTimeoutMs={deferInteractiveChrome ? 0 : undefined}
                  interactiveChromeActivateOnIdle={!deferInteractiveChrome}
                  deferImageLoading={index >= FALLBACK_RENDERED_IMAGE_COUNT}
                  disableAvifTier={isFallbackTierIndex(index)}
                />
              )}

              {inlineAdBreakpoints.includes(index + 1) && (
                <div className="col-span-2 -mx-3 my-2 hidden items-center justify-center min-[300px]:flex sm:mx-0 md:my-4 lg:col-span-4">
                  <DeferredAdUnit
                    activateOnInteraction
                    activateOnScroll
                    placementKey="PRODUCT_GRID_MPU"
                    slotInstance={`home-${index + 1}`}
                    timeoutMs={0}
                  />
                </div>
              )}
            </Fragment>
          ))}
        </div>
      )}

      {hasMoreProducts && (
        <div className="mt-8 flex flex-col items-center gap-2">
          <button
            aria-busy={isLoadingMore || undefined}
            disabled={isLoadingMore}
            onClick={handleLoadMore}
            type="button"
            className="px-8 py-3 bg-store-primary hover:bg-store-primary/90 text-store-primary-text font-semibold rounded-xl transition-all duration-200 active:scale-95 disabled:opacity-60"
          >
            {isLoadingMore ? 'Loading More Products...' : 'Load More Products'}
          </button>
          <span className="ogabassey-home-products__count">
            Showing {visibleProducts.length} of {effectiveTotalCount} products
          </span>
          {loadError && (
            <p
              role="status"
              className="text-xs font-medium text-[var(--store-danger-text,hsl(var(--destructive)))] text-center"
            >
              {loadError}
            </p>
          )}
        </div>
      )}

      {bindings.particles.length > 0 && (
        <DeferredFloatingParticles particles={bindings.particles} />
      )}
    </section>
  );

  if (!InteractionBindings) {
    return renderGrid(STATIC_BINDINGS, true);
  }

  return (
    <InteractionBindings>
      {(bindings) => renderGrid(bindings, false)}
    </InteractionBindings>
  );
}
