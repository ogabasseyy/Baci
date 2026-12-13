// Only the same-origin shopping bridge uses the cart's anonymous quota key.
// Bank verification, customer linking and delivery estimates retain their
// separate protections. Avoid making new routes eligible by prefix.
const CHATWOOT_CART_POSTS = new Set([
  '/api/storefront/chatwoot/context/challenge',
  '/api/storefront/chatwoot/context/verify',
  '/api/storefront/chatwoot/context/authorize',
  '/api/storefront/chatwoot/products',
  '/api/storefront/chatwoot/cart/add',
  '/api/storefront/chatwoot/cart/quantity',
  '/api/storefront/chatwoot/checkout-turn',
  '/api/storefront/chatwoot/delivery-confirmation',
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
