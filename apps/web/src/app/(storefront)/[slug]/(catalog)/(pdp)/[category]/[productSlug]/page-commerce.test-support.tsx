import type { ReactNode } from 'react';
import { vi } from 'vitest';

const {
  mockOgabasseyPdpCriticalCommerce,
  mockOgabasseyPdpCriticalCommerceProvider,
  mockOgabasseyPdpCriticalCommerceSummary,
} = vi.hoisted(() => ({
  mockOgabasseyPdpCriticalCommerce: vi.fn<(props: unknown) => void>(),
  mockOgabasseyPdpCriticalCommerceProvider: vi.fn<(props: unknown) => void>(),
  mockOgabasseyPdpCriticalCommerceSummary: vi.fn<() => void>(),
}));

vi.mock('@/components/storefront/ogabassey/pdp/critical-commerce', () => ({
  OgabasseyPdpCriticalCommerce: (props: unknown) => {
    mockOgabasseyPdpCriticalCommerce(props);
    return (
      <aside aria-label="Purchase options">
        <button type="button">Mock Add to Cart</button>
      </aside>
    );
  },
}));

vi.mock(
  '@/components/storefront/ogabassey/pdp/critical-product-image',
  async () => {
    const fixtures = await vi.importMock<Record<string, unknown>>(
      '@/components/storefront/ogabassey/pdp/critical-commerce-entry.client'
    );
    return {
      OgabasseyPdpCriticalProductImage:
        fixtures.OgabasseyPdpCriticalProductImage,
    };
  }
);

vi.mock(
  '@/components/storefront/ogabassey/pdp/critical-commerce-condition.client',
  async () => {
    const fixtures = await vi.importMock<Record<string, unknown>>(
      '@/components/storefront/ogabassey/pdp/critical-commerce-entry.client'
    );
    return {
      OgabasseyPdpCriticalConditionBadge:
        fixtures.OgabasseyPdpCriticalConditionBadge,
    };
  }
);

vi.mock(
  '@/components/storefront/ogabassey/pdp/critical-commerce-entry.client',
  () => ({
    OgabasseyPdpCriticalProductImage: ({
      alt,
      fallbackImage,
    }: {
      alt: string;
      fallbackImage: string;
    }) => (
      // biome-ignore lint/performance/noImgElement: next/image-backed critical image test double
      <img
        alt={alt}
        data-fetch-priority="high"
        data-loader-prop="false"
        data-loading="eager"
        data-preload="false"
        src={`https://cdn.ogabassey.com/image/width=640,quality=35,format=auto/${fallbackImage.replace(
          /^https:\/\/cdn\.ogabassey\.com\//,
          ''
        )}`}
      />
    ),
    OgabasseyPdpCriticalCommerceProvider: ({
      children,
      ...props
    }: {
      children: ReactNode;
    }) => {
      mockOgabasseyPdpCriticalCommerceProvider(props);
      return <div data-testid="critical-commerce-provider">{children}</div>;
    },
    OgabasseyPdpCriticalConditionBadge: ({
      fallbackCondition,
    }: {
      fallbackCondition?: string | null;
    }) => <span data-ogabassey-pdp-condition>{fallbackCondition}</span>,
    OgabasseyPdpCriticalCommerceSummary: () => {
      mockOgabasseyPdpCriticalCommerceSummary();
      return <div data-testid="critical-commerce-summary" />;
    },
    OgabasseyPdpCriticalQuerySync: () => null,
  })
);

export {
  mockOgabasseyPdpCriticalCommerce,
  mockOgabasseyPdpCriticalCommerceProvider,
  mockOgabasseyPdpCriticalCommerceSummary,
};
