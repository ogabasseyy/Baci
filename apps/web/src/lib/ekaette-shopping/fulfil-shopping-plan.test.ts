import { expect, it, vi } from 'vitest';
import { fulfilShoppingPlan } from './fulfil-shopping-plan';

const tenant = {
  merchantId: crypto.randomUUID(),
  merchantSlug: 'store-fixture',
  businessName: 'Shop',
  currencyCode: 'NGN',
  agenticCheckoutEnabled: false,
  priceNegotiationEnabled: false,
};
const store = { read: vi.fn(), write: vi.fn().mockResolvedValue('checkpoint') };

it('does not fulfil a transfer as a shopping plan or save a shopping choice', async () => {
  const retainChoice = vi.fn();
  const result = await fulfilShoppingPlan({
    tenant,
    store,
    deadlineMs: 1000,
    signal: new AbortController().signal,
    last: { role: 'user', content: 'Support' },
    messages: [],
    admitted: false,
    retainChoice,
    search: undefined,
    plan: { intent: 'handoff', priority: null, budget: null, targets: [] },
  });
  expect(result).toBeNull();
  expect(retainChoice).not.toHaveBeenCalled();
  expect(store.write).not.toHaveBeenCalled();
});
