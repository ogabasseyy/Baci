import { expect, it, vi } from 'vitest';
import { turnReceipt } from '@/lib/ekaette-shopping/shopping-checkpoint';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import { finishChatTurn } from './finish-chat-turn';
import { pendingMerchantLookup } from './pending-merchant-lookup';

type PrivateInterpreter =
  typeof import('@/lib/ekaette-shopping/private-interpretation');
vi.mock(
  '@/lib/ekaette-shopping/private-interpretation',
  async (importOriginal) => ({
    ...(await importOriginal<PrivateInterpreter>()),
    privateWorkerUnconfigured: () => true,
  })
);
const tenant = {
  merchantId: crypto.randomUUID(),
  merchantSlug: 'store-fixture',
  businessName: 'Shop',
  currencyCode: 'NGN',
  agenticCheckoutEnabled: false,
  priceNegotiationEnabled: false,
};

it.each([
  'Good afternoon',
  'Please get me a person',
])('uses explicit support controls without inferring a request from %s on an unconfigured store', async (content) => {
  const recover = vi.fn();
  const response = await finishChatTurn({
    req: new Request('https://shop.test/api/chat'),
    tenant,
    primaryFailed: false,
    catalogueAction: undefined,
    boundary: 'conversation',
    previous: undefined,
    latest: { role: 'user', content },
    advice: undefined,
    brief: shoppingBrief(content, 'NGN'),
    lookup: pendingMerchantLookup(tenant, () => 1000),
    terminal: turnReceipt(tenant.merchantId, 'service'),
    recover,
  });
  expect(response.headers.has('x-baci-chat-fallback')).toBe(false);
  expect(await response.text()).toContain('Contact support');
  expect(recover).not.toHaveBeenCalled();
});
