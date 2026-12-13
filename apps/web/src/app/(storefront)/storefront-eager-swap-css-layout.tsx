import '@/app/(storefront)/storefront-core.css';
import '@/app/(storefront)/storefront-swap.css';
import type { ReactNode } from 'react';

export function StorefrontEagerSwapCssLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
