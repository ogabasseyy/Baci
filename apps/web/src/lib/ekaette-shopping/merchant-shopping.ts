import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';

// Only the trusted tenant resolver can select a merchant. Sharing the device
// connector never enables another store's payments, campaigns or checkout.
export function merchantShopping(
  tenant: Pick<AgenticChatTenant, 'merchantId' | 'merchantSlug'>
) {
  if (tenant.merchantSlug === 'ogabassey') return true;
  return Boolean(
    tenant.merchantId &&
      process.env.EKAETTE_DEVICE_MERCHANT_IDS?.split(',').some(
        (id) => id.trim() === tenant.merchantId
      )
  );
}
