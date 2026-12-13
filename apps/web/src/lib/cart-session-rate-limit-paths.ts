// Only the same-origin shopping bridge uses the cart's anonymous quota key.
// Paid AI turns and address search must keep their original network limit,
// even across multiple browser identifiers. Also exclude bank verification,
// customer linking and delivery estimates. Never match by prefix.
const CHATWOOT_CART_POSTS = new Set([
  '/api/storefront/chatwoot/context/challenge',
  '/api/storefront/chatwoot/context/verify',
  '/api/storefront/chatwoot/context/authorize',
  '/api/storefront/chatwoot/products',
  '/api/storefront/chatwoot/cart/add',
  '/api/storefront/chatwoot/cart/quantity',
]);

export function isShoppingSessionRequest(
  pathname: string,
  method: string
): boolean {
  if (method === 'GET') {
    return (
      pathname === '/api/storefront/cart/realtime' ||
      pathname === '/api/storefront/cart/continuity'
    );
  }
  return method === 'POST' && CHATWOOT_CART_POSTS.has(pathname);
}
