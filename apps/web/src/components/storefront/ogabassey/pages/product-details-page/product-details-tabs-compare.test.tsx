import { render, screen } from '@testing-library/react';
import {
  type ComponentType,
  type ReactNode,
  useEffect,
  useState,
} from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OgabasseyPdpDeferredTabProduct } from '@/components/storefront/ogabassey/pdp/deferred-product-payload';
import type { ProductDetailsActiveTab } from './use-product-details-state';

const dynamicSpy = vi.hoisted(() => ({
  loaderCalls: 0,
  options: undefined as
    | { loading?: () => ReactNode; ssr?: boolean }
    | undefined,
}));

vi.mock('next/dynamic', () => ({
  default: <P extends Record<string, unknown>>(
    loader: () => Promise<ComponentType<P> | { default: ComponentType<P> }>,
    options?: { loading?: () => ReactNode; ssr?: boolean }
  ) => {
    dynamicSpy.options = options;
    return function DynamicMock(props: P) {
      const [Loaded, setLoaded] = useState<ComponentType<P> | null>(null);
      useEffect(() => {
        let cancelled = false;
        dynamicSpy.loaderCalls += 1;
        void loader().then((mod) => {
          if (!cancelled) {
            const Resolved =
              typeof mod === 'function' ? mod : mod.default;
            setLoaded(() => Resolved);
          }
        });
        return () => {
          cancelled = true;
        };
      }, []);

      if (!Loaded) {
        return options?.loading ? <>{options.loading()}</> : null;
      }
      return <Loaded {...props} />;
    };
  },
}));

vi.mock('../../components/ProductComparisonTable', () => ({
  ProductComparisonTable: () => (
    <table aria-label="Comparison Table">
      <tbody>
        <tr>
          <td>Comparison Table</td>
        </tr>
      </tbody>
    </table>
  ),
}));

import { ProductDetailsTabs } from './product-details-tabs';

const productData: OgabasseyPdpDeferredTabProduct = {
  brand: 'TestBrand',
  colorImages: {},
  colors: [],
  condition: 'new',
  detailedSpecs: [],
  displaySize: '6.1 inches',
  id: 'prod-1',
  image: 'https://example.com/img.jpg',
  images: ['https://example.com/img.jpg'],
  name: 'Test Product',
  platforms: [],
  price: '₦10,000',
  ram: '8GB',
  rating: 4,
  rawPrice: 10000,
  reviewCount: 12,
  slug: 'test-product',
  specs: [],
  storage: ['128GB'],
};

function renderCompareTabs(activeTab: ProductDetailsActiveTab) {
  return render(
    <ProductDetailsTabs
      activeTab={activeTab}
      descriptionSlot={<p>Product description</p>}
      normalizedReviewRatingWidth="80%"
      onSelectTab={vi.fn()}
      productData={productData}
      storeSlug="test-store"
    />
  );
}

describe('ProductDetailsTabs — lazy compare tab', () => {
  beforeEach(() => {
    dynamicSpy.loaderCalls = 0;
  });

  it('defers loading ProductComparisonTable until the compare tab is active', () => {
    expect(dynamicSpy.options?.ssr).toBe(false);
    expect(typeof dynamicSpy.options?.loading).toBe('function');

    renderCompareTabs('description');
    renderCompareTabs('specs');
    renderCompareTabs('reviews');

    expect(dynamicSpy.loaderCalls).toBe(0);
    expect(
      screen.queryByRole('table', { name: /comparison table/i })
    ).not.toBeInTheDocument();
  });

  it('renders the compare tabpanel and lazy-loads ProductComparisonTable when activeTab is "compare"', async () => {
    renderCompareTabs('compare');

    expect(
      screen.getByRole('tabpanel', { name: /compare/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('status', { name: /loading comparison table/i })
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('table', { name: /comparison table/i })
    ).toBeInTheDocument();
    expect(dynamicSpy.loaderCalls).toBe(1);
  });
});
