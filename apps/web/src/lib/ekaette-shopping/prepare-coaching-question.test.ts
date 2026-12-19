import { expect, it, vi } from 'vitest';
import { prepareCoachingQuestion } from './prepare-coaching-question';

const tenant = {
  merchantId: crypto.randomUUID(),
  merchantSlug: 'store-fixture',
  businessName: 'Shop',
  currencyCode: 'NGN',
  agenticCheckoutEnabled: false,
  priceNegotiationEnabled: false,
};
const store = { read: vi.fn(), write: vi.fn().mockResolvedValue('checkpoint') };

it('binds the checkpoint to the same question that reaches the shopper', async () => {
  const result = await prepareCoachingQuestion({
    plan: { intent: 'clarify', targets: [], priority: 'camera', budget: null },
    missing: 'budget',
    last: { role: 'user', content: 'I want a camera phone' },
    tenant,
    store,
  });
  expect(result.checkpoint).toBe('checkpoint');
  expect(result.reply.text).toMatch(/spend/i);
  expect(store.write).toHaveBeenCalledWith(result.state, result.reply.text);
});
