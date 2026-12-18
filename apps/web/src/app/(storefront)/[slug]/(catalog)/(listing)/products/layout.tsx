import type { ReactNode } from 'react';
import { StorefrontEagerListingCssLayout } from '@/app/(storefront)/storefront-eager-listing-css-layout';
import { StorefrontRouteAppearance } from '@/app/(storefront)/storefront-route-appearance';
import {
  getOgabasseyStaticParams,
  isOgabasseyStaticTenant,
} from '../../../ogabassey-static-params';

const PRODUCTS_HEADER_RESERVE_CSS = `
  .storefront-ppr-static-shell:has([data-ogabassey-products-route])
  .storefront-header-slot:not([data-hide-navigation="true"]):not(:has(header, nav)) {
    min-height: 121px;
  }
`;

export function generateStaticParams() {
  return getOgabasseyStaticParams();
}

export default async function ProductsLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return (
    <StorefrontEagerListingCssLayout>
      {isOgabasseyStaticTenant(slug) && (
        <>
          <style href="ogabassey-products-header-reserve" precedence="high">
            {PRODUCTS_HEADER_RESERVE_CSS}
          </style>
          <span data-ogabassey-products-route hidden />
        </>
      )}
      <StorefrontRouteAppearance identifier={slug}>
        {children}
      </StorefrontRouteAppearance>
    </StorefrontEagerListingCssLayout>
  );
}
