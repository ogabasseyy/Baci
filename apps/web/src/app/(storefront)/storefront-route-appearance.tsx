import type { ReactNode } from 'react';
import {
  getStorefrontAppearanceClassName,
  resolveKnownStorefrontAppearance,
} from '@/components/storefront/storefront-appearance';

/** Resolves known storefront colors in the server-rendered route content. */
export function StorefrontRouteAppearance({
  children,
  identifier,
}: {
  children: ReactNode;
  identifier: string;
}) {
  const appearance = resolveKnownStorefrontAppearance(identifier);
  return appearance ? (
    <div className={getStorefrontAppearanceClassName(appearance)}>
      {children}
    </div>
  ) : (
    children
  );
}
