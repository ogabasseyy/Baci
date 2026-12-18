import { storefrontRouteSegments } from '@/config/storefront-route-segments';

const NON_SLUG_FIRST_SEGMENTS = new Set<string>([
  ...storefrontRouteSegments.STOREFRONT_ROUTE_FIRST_SEGMENTS,
  'admin',
  'auth',
  'builder',
  'dashboard',
  'feeds',
  'login',
  'onboarding',
  'payments',
  'reset-password',
]);

/**
 * Returns true on checkout, order-success, and payment conversion routes
 * where marketing pixels must load immediately so conversion tracking is
 * never delayed.
 */
export function isConversionRoutePathname(
  pathname: string | null | undefined
): boolean {
  if (!pathname) {
    return false;
  }

  const cleanPath = pathname.split('?')[0]?.split('#')[0] ?? '';
  const segments = cleanPath
    .split('/')
    .filter(Boolean)
    .map((segment) => segment.toLowerCase());

  if (segments.length === 0) {
    return false;
  }

  const [first, second, third] = segments;

  if (
    first === 'checkout' ||
    first === 'order-success' ||
    (first === 'account' && second === 'checkout-return') ||
    (first === 'payments' && second === 'oxygen')
  ) {
    return true;
  }

  if (NON_SLUG_FIRST_SEGMENTS.has(first)) {
    return false;
  }

  return (
    second === 'checkout' ||
    second === 'order-success' ||
    (second === 'account' && third === 'checkout-return')
  );
}
