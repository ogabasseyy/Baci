import { resolveCatalogTenant } from '@/lib/ekaette-shopping/catalog-tenant';
import { withChatTenantHeader } from './chat-tenant';
import { tryOgabasseyPhoneResponse } from './ogabassey-phone-response';
import { withTimeout } from './route-helpers';
export async function catalogOnlyResponse(
  req: Request,
  messages: Parameters<typeof tryOgabasseyPhoneResponse>[1],
  remaining: () => number
) {
  if (!process.env.EKAETTE_DEVICE_MERCHANT_IDS?.trim()) return null;
  const tenant = await withTimeout(
    resolveCatalogTenant(req),
    remaining(),
    'Catalog tenant lookup timed out'
  ).catch(() => null);
  if (!tenant) return null;
  const response = await tryOgabasseyPhoneResponse(
    req,
    messages,
    tenant,
    remaining()
  );
  return response ? withChatTenantHeader(response, tenant.merchantSlug) : null;
}
