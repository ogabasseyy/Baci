import { expect, it } from 'vitest';
import { shoppingBrief } from '@/lib/ekaette-shopping/shopping-evidence';
import { createAdvisoryRecovery } from './create-advisory-recovery';

const tenant = {
  merchantId: crypto.randomUUID(),
  merchantSlug: 'store-fixture',
  businessName: 'Shop',
  currencyCode: 'NGN',
  agenticCheckoutEnabled: false,
  priceNegotiationEnabled: false,
};

it('asks for the missing product instead of comparing one item to an invented alternative', async () => {
  const recovery = createAdvisoryRecovery(
    new Request('https://shop.test/api/chat'),
    tenant,
    'session',
    () => 5000
  );
  const reply = await recovery(
    shoppingBrief('Compare iPhone 13', 'NGN', {
      action: 'compare',
      priority: null,
      subject: null,
    })
  );
  expect(await reply.text()).toContain('two product links');
});
