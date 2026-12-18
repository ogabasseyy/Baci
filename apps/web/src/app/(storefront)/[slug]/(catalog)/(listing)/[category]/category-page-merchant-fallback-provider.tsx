'use client';

import type { ReactNode } from 'react';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import type {
  MerchantData,
  RoutingMode,
  StorefrontShellSnapshot,
} from '@/hooks/merchant/types';
import { useMerchantSafe } from '@/hooks/use-merchant-client';

interface CategoryPageMerchantFallbackProviderProps {
  children: ReactNode;
  fallbackMerchant: MerchantData;
  fallbackRoutingMode: RoutingMode;
  fallbackSlug: string;
}

/**
 * Seeds the minimal 7-field merchant context before the root layout's tenant
 * bridge hydrates, then defers to the full outer snapshot once available so
 * descendants never observe a shadowed merchant or stale navigation state.
 */
export function CategoryPageMerchantFallbackProvider({
  children,
  fallbackMerchant,
  fallbackRoutingMode,
  fallbackSlug,
}: CategoryPageMerchantFallbackProviderProps) {
  const outerContext = useMerchantSafe();
  const outerSnapshot: StorefrontShellSnapshot | null = outerContext?.merchant
    ? {
        merchant: outerContext.merchant,
        routingMode: outerContext.routingMode,
        basePath: outerContext.basePath,
        navigationCategories: outerContext.navigationCategories,
      }
    : null;

  return (
    <StorefrontMerchantProvider
      initialMerchant={fallbackMerchant}
      initialRoutingMode={fallbackRoutingMode}
      // Preserve StorefrontMerchantProvider's loading=false default when no outer
      // bridge exists (SSR merchant is already resolved), while mirroring the
      // outer layout bridge's loading signal when mounted.
      loading={outerContext?.loading ?? false}
      navigationCategories={outerContext?.navigationCategories ?? []}
      shellSnapshot={outerSnapshot}
      slug={fallbackSlug}
    >
      {children}
    </StorefrontMerchantProvider>
  );
}
