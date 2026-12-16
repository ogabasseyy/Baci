'use client';

import { formatCanonicalProductConditionLabel } from '@baci/shared/lib';
import { ArrowRightLeft } from 'lucide-react';
import dynamic from 'next/dynamic';
import { type ReactNode, useEffect, useState } from 'react';
import type { OgabasseyPdpDeferredTabProduct } from '@/components/storefront/ogabassey/pdp/deferred-product-payload';
import type { ProductDetailsActiveTab } from './use-product-details-state';

type ReviewsSectionComponent =
  (typeof import('@/components/storefront/reviews-section'))['ReviewsSection'];

function DeferredReviewsTabPanel({
  productId,
  productName,
}: {
  productId: string;
  productName: string;
}) {
  const [LoadedReviewsSection, setLoadedReviewsSection] =
    useState<ReviewsSectionComponent | null>(null);

  useEffect(() => {
    let cancelled = false;
    void import('@/components/storefront/reviews-section').then((mod) => {
      if (!cancelled) {
        setLoadedReviewsSection(() => mod.ReviewsSection);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!LoadedReviewsSection) {
    return (
      <div
        id="reviews"
        role="status"
        aria-live="polite"
        aria-busy="true"
        aria-label="Loading customer reviews..."
        className="animate-pulse space-y-4 py-6"
      >
        <div className="h-8 w-1/3 rounded bg-muted" />
        <div className="h-24 w-full rounded bg-muted" />
      </div>
    );
  }

  return (
    <LoadedReviewsSection
      productId={productId}
      productName={productName}
      className="py-0"
    />
  );
}

const ProductComparisonTable = dynamic(
  () =>
    import('../../components/ProductComparisonTable').then(
      (mod) => mod.ProductComparisonTable
    ),
  {
    ssr: false,
    loading: () => (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        aria-label="Loading comparison table..."
        className="animate-pulse space-y-4 py-6"
      >
        <div className="h-8 w-1/3 rounded bg-muted" />
        <div className="h-4 w-full rounded bg-muted" />
        <div className="h-4 w-5/6 rounded bg-muted" />
      </div>
    ),
  }
);

interface ProductDetailsTabsProps {
  activeTab: ProductDetailsActiveTab;
  /**
   * Server-rendered product description (a `<SafeHtml>` element). Composed in
   * the RSC boundary (`deferred-detail-island.tsx`) and injected as a slot so
   * `sanitize-html` (254 KB) never ships in this client tabs chunk.
   */
  descriptionSlot?: ReactNode;
  normalizedReviewRatingWidth: string;
  onSelectTab: (tab: ProductDetailsActiveTab) => void;
  productData: OgabasseyPdpDeferredTabProduct;
  storeSlug: string;
}

export function ProductDetailsTabs({
  activeTab,
  descriptionSlot,
  onSelectTab,
  productData,
  storeSlug,
}: ProductDetailsTabsProps) {
  const conditionLabel =
    formatCanonicalProductConditionLabel(productData.condition) ??
    productData.condition;

  return (
    <div
      className="ogabassey-pdp-tabs"
      id={activeTab === 'reviews' ? undefined : 'reviews'}
    >
      <div className="ogabassey-pdp-tabs__tablist" role="tablist">
        {[
          ['description', 'Description'],
          ['specs', 'Specifications'],
          ['reviews', `Reviews (${productData.reviewCount})`],
          ['compare', 'Compare'],
        ].map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => onSelectTab(value as ProductDetailsActiveTab)}
            className="ogabassey-pdp-tabs__tab"
            data-active={activeTab === value ? 'true' : undefined}
            data-with-icon={value === 'compare' ? 'true' : undefined}
            role="tab"
            aria-selected={activeTab === value}
            aria-controls={`tab-${value}`}
            id={`tab-btn-${value}`}
          >
            {value === 'compare' && <ArrowRightLeft size={18} />}
            {label}
          </button>
        ))}
      </div>

      <div className="ogabassey-pdp-tabs__panel-frame">
        {activeTab === 'description' && (
          <div
            role="tabpanel"
            id="tab-description"
            aria-labelledby="tab-btn-description"
            className="ogabassey-pdp-tabs__panel"
          >
            {descriptionSlot}
            <div className="ogabassey-pdp-tabs__summary-card">
              <h2 className="ogabassey-pdp-tabs__summary-title">
                Key Highlights
              </h2>
              <ul className="ogabassey-pdp-tabs__summary-list">
                {productData.specs.length > 0 ? (
                  productData.specs.slice(0, 5).map((spec) => (
                    <li key={`${spec.label}-${spec.value}`}>
                      <span className="ogabassey-pdp-tabs__summary-label">
                        {spec.label}:
                      </span>{' '}
                      {spec.value}
                    </li>
                  ))
                ) : (
                  <>
                    {productData.displaySize && (
                      <li>{productData.displaySize} Display</li>
                    )}
                    {productData.ram && <li>{productData.ram} RAM</li>}
                    {productData.storage[0] && (
                      <li>{productData.storage[0]} Storage</li>
                    )}
                    {conditionLabel && <li>Condition: {conditionLabel}</li>}
                    <li>{productData.brand} Official Warranty</li>
                  </>
                )}
              </ul>
            </div>
          </div>
        )}

        {activeTab === 'specs' && (
          <div
            role="tabpanel"
            id="tab-specs"
            aria-labelledby="tab-btn-specs"
            className="ogabassey-pdp-tabs__spec-grid"
          >
            {productData.detailedSpecs.map((section) => (
              <div
                key={section.category}
                className="ogabassey-pdp-tabs__panel ogabassey-pdp-tabs__spec-card"
              >
                <h3 className="ogabassey-pdp-tabs__spec-title">
                  {section.category}
                </h3>
                <ul className="ogabassey-pdp-tabs__spec-list">
                  {section.items.map((item) => (
                    <li
                      key={`${item.label}-${item.value}`}
                      className="ogabassey-pdp-tabs__spec-row"
                    >
                      <span className="ogabassey-pdp-tabs__spec-label">
                        {item.label}
                      </span>
                      <span className="ogabassey-pdp-tabs__spec-value">
                        {item.value}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'reviews' && (
          <div
            role="tabpanel"
            id="tab-reviews"
            aria-labelledby="tab-btn-reviews"
            className="ogabassey-pdp-tabs__panel"
          >
            <DeferredReviewsTabPanel
              productId={String(productData.id)}
              productName={productData.name}
            />
          </div>
        )}

        {activeTab === 'compare' && (
          <div
            role="tabpanel"
            id="tab-compare"
            aria-labelledby="tab-btn-compare"
            className="ogabassey-pdp-tabs__panel"
          >
            <ProductComparisonTable
              mainProduct={{ ...productData, description: '' }}
              storeSlug={storeSlug}
            />
          </div>
        )}
      </div>
    </div>
  );
}
