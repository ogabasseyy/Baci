import { OGABASSEY_DOMAIN, OGABASSEY_SLUG } from '@/config/ogabassey';
import { isCartOrCheckoutPath } from '../is-cart-or-checkout-path';

/** The public URL and the storefront rewrite can have different prefixes. */
export function isOgabasseyPurchasePath(pathname: string | null): boolean {
  const prefix = pathname?.startsWith(`/${OGABASSEY_DOMAIN}/`)
    ? OGABASSEY_DOMAIN
    : OGABASSEY_SLUG;
  return isCartOrCheckoutPath(pathname, prefix);
}
