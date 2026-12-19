import { expect, it } from 'vitest';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import { pendingMerchantLookup } from './pending-merchant-lookup';

const tenant = {
  merchantId: crypto.randomUUID(),
  merchantSlug: 'store-fixture',
  businessName: 'Shop',
  currencyCode: 'NGN',
  agenticCheckoutEnabled: false,
  priceNegotiationEnabled: false,
};

it('does not start a lookup when the original request has been cancelled', async () => {
  const request = new Request('https://shop.test/api/chat', {
    signal: AbortSignal.abort(),
  });
  const lookup = pendingMerchantLookup(tenant, () => 5000);
  const text = 'How much is the dress?';
  const reply = await lookup.resolve(request, text, shoppingBrief(text, 'NGN'));
  expect(reply.status).toBe(499);
  expect(reply.headers.has('x-baci-chat-fallback')).toBe(false);
});
it('hands off only the active request when the catalogue deadline has elapsed', async () => {
  const text = 'How much is the dress?';
  const lookup = pendingMerchantLookup(tenant, () => 0);
  const response = await lookup.resolve(
    new Request('https://shop.test/api/chat'),
    text,
    shoppingBrief(text, 'NGN')
  );
  expect(response.headers.get('x-baci-chat-fallback')).toBe(
    'catalog_unavailable'
  );
});
