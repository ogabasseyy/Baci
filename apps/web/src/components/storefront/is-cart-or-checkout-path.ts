export function isCartOrCheckoutPath(
  pathname: string | null,
  storeSlug: string | undefined
): boolean {
  const segments = pathname?.split('/').filter(Boolean);
  if (!segments?.length) return false;
  const route = segments[segments[0] === storeSlug ? 1 : 0];
  return route === 'cart' || route === 'checkout';
}
