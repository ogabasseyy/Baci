import 'server-only';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { resolveStorefrontMerchantFromRequest } from '@/lib/storefront-merchant';
import { createAnonClient } from '@/lib/supabase/anon';
import { merchantShopping } from './merchant-shopping';

type Store = {
  id: string;
  slug: string;
  business_name: string;
  is_published: boolean | null;
  payout_currency: string | null;
};
function project(store: Store): AgenticChatTenant | null {
  const tenant = {
    merchantId: store.id,
    merchantSlug: store.slug,
    businessName: store.business_name,
    agenticCheckoutEnabled: false,
    priceNegotiationEnabled: false,
    currencyCode: store.payout_currency ?? '',
  };
  if (
    !store.is_published ||
    !store.slug ||
    store.slug === 'ogabassey' ||
    !merchantShopping(tenant) ||
    !/^[A-Z]{3}$/.test(tenant.currencyCode)
  )
    return null;
  return tenant;
}

// These additional storefronts can only invoke the public catalog responder.
// Never use this path as a fallback identity for checkout, accounts or payments.
export async function resolveCatalogTenant(
  source: Request | { inboxMerchantId: string }
) {
  if (!process.env.EKAETTE_DEVICE_MERCHANT_IDS?.trim()) return null;
  if ('inboxMerchantId' in source) {
    const id = source.inboxMerchantId;
    if (!merchantShopping({ merchantId: id, merchantSlug: '' })) return null;
    const { data, error } = await createAnonClient()
      .from('merchants')
      .select('id,slug,business_name,is_published,payout_currency')
      .eq('id', id)
      .maybeSingle();
    return error || !data || data.id !== id ? null : project(data);
  }
  if (!source.headers.get('host')?.trim()) return null;
  const resolved = await resolveStorefrontMerchantFromRequest({
    request: source,
    rootDomain: process.env.NEXT_PUBLIC_ROOT_DOMAIN?.trim() || 'usebaci.com',
    lookupError: 'Storefront lookup failed',
    notFoundError: 'Storefront not found',
  });
  if (!resolved.success) return null;
  const hint = source.headers
    .get('x-baci-storefront-slug')
    ?.trim()
    .toLowerCase();
  return hint && hint !== resolved.merchant.slug
    ? null
    : project(resolved.merchant);
}
