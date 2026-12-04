import type { ReactNode } from 'react';
import { StorefrontEagerListingCssLayout } from '@/app/(storefront)/storefront-eager-listing-css-layout';
import { StorefrontRouteAppearance } from '@/app/(storefront)/storefront-route-appearance';

export default async function CategoryLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return (
    <StorefrontEagerListingCssLayout>
      <StorefrontRouteAppearance identifier={slug}>
        {children}
      </StorefrontRouteAppearance>
    </StorefrontEagerListingCssLayout>
  );
}
