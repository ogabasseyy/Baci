import { OGABASSEY_DOMAIN } from '@/config/ogabassey';
import { isCartOrCheckoutPath } from '../is-cart-or-checkout-path';

/** The public URL and the storefront rewrite can have different prefixes. */
export function isOgabasseyPurchasePath(pathname: string | null): boolean {
  const prefix = pathname?.startsWith(`/${OGABASSEY_DOMAIN}/`)
    ? OGABASSEY_DOMAIN
    : 'ogabassey';
  return isCartOrCheckoutPath(pathname, prefix);
}
